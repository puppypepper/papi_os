use crate::memory::page_mapper::MapPhysicalPageError::{
    MappingFailed, UnalignedPhysicalAddress, UnalignedVirtualAddress,
};
use crate::memory::BootInfoFrameAllocator;
use x86_64::registers::control::{Cr3, Cr3Flags};
use x86_64::structures::paging::mapper::{MapToError, MappedFrame, TranslateResult};
use x86_64::structures::paging::{
    FrameAllocator, Mapper, OffsetPageTable, Page, PageTable, PageTableFlags, PhysFrame, Size2MiB,
    Size4KiB, Translate,
};
use x86_64::{PhysAddr, VirtAddr};

// Build a mapper for the page tables that the bootloader already installed.
// The offset comes from `BootInfo::physical_memory_offset`.
//
// We do not create a fresh paging hierarchy here. We reuse the one that is
// already active when the bootloader enters the kernel.
pub unsafe fn init_page_mapper(physical_memory_offest: &PhysicalMemoryOffest) -> PageMapper {
    let level4_table = active_level4_table(physical_memory_offest);

    PageMapper {
        page_table: OffsetPageTable::new(level4_table, physical_memory_offest.as_virt_addr()),
    }
}

// Read CR3 to find the currently active level 4 page table frame, then convert
// that physical address into a virtual address through the bootloader's
// "physical memory is mapped at this offset" contract.
//
// Why "level 4"?
// In x86_64 long mode, normal 4 KiB paging uses a 4-level hierarchy:
//
//   level 4 -> level 3 -> level 2 -> level 1 -> final 4 KiB page
//
// CR3 always points to the top-level table of the current address space, so
// the first table we recover from the CPU is the level 4 table.
unsafe fn active_level4_table(
    physical_memory_offest: &PhysicalMemoryOffest,
) -> &'static mut PageTable {
    let (level4_table_frame, _): (PhysFrame, Cr3Flags) = Cr3::read();
    let physical_address: PhysAddr = level4_table_frame.start_address();
    let virtual_address: VirtAddr =
        physical_memory_offest.as_virt_addr() + physical_address.as_u64();
    let page_table_ptr: *mut PageTable = virtual_address.as_mut_ptr();

    &mut *page_table_ptr
}

pub struct PhysicalMemoryOffest(u64);

impl PhysicalMemoryOffest {
    pub const fn new(offset: u64) -> Self {
        Self(offset)
    }

    // Internally we still use `x86_64::VirtAddr`, but the wrapper keeps that
    // detail inside `memory.rs`. The offset itself is just an address in the
    // kernel's virtual address space.
    pub(crate) fn as_virt_addr(&self) -> VirtAddr {
        VirtAddr::new(self.0)
    }

    pub fn as_u64(&self) -> u64 {
        self.0
    }
}

// Facade type for the active paging state.
// `main.rs` can hold this value without depending on `OffsetPageTable` directly.
//
// A "mapper" is the object responsible for manipulating page-table mappings:
// it knows how to translate "map this virtual page to that physical frame"
// into concrete page-table writes.
pub struct PageMapper {
    page_table: OffsetPageTable<'static>,
}

impl PageMapper {
    // Map one 4 KiB virtual page to one 4 KiB physical frame.
    //
    // Paging works at page granularity, so even if later code writes only a
    // single `u64`, the CPU still needs a page-table entry for the whole page
    // containing that address.
    pub fn map_page(
        &mut self,
        virt_addr_raw: u64,
        boot_info_frame_allocator: &mut BootInfoFrameAllocator,
    ) {
        let virt_addr: VirtAddr = VirtAddr::new(virt_addr_raw);
        let page: Page<Size4KiB> = Page::containing_address(virt_addr);

        let frame: PhysFrame = boot_info_frame_allocator
            .allocate_frame()
            .expect("failed to allocate physical frame");

        // `PRESENT` means the page is valid and may participate in address
        // translation. `WRITABLE` means writes through this mapping are allowed.
        // Without these flags, the CPU would either reject the mapping or treat
        // it as read-only.
        let flags = PageTableFlags::PRESENT | PageTableFlags::WRITABLE;

        let flush = unsafe {
            // `map_to` updates the page-table hierarchy so that `page` resolves
            // to `frame`. If intermediate page tables are missing, it uses the
            // frame allocator to create them.
            self.page_table
                .map_to(page, frame, flags, boot_info_frame_allocator)
                .expect("map_to failed")
        };

        // The CPU caches recent virtual->physical translations in the TLB
        // (Translation Lookaside Buffer). After changing the page tables, we
        // must invalidate the stale cached entry so future accesses use the new
        // mapping we just installed.
        flush.flush();
    }

    /// Maps one 4 KiB virtual page to a caller-selected physical frame.
    ///
    /// The target frame comes from `phys_addr_raw`. The frame allocator is
    /// used only if `map_to` needs to create additional page tables.
    /// Caller-supplied flags are passed through unchanged, including the
    /// access permissions and cache attributes needed for an MMIO mapping.
    ///
    /// # Errors
    /// Returns the supplied address if either page/frame start is not aligned
    /// to 4 KiB. Mapping failures preserve the underlying `MapToError`.
    ///
    /// # Panics
    /// Panics if a raw address is rejected by `VirtAddr::new` or `PhysAddr::new`.
    /// Invalid-address errors are separate from the alignment errors returned
    /// by this method.
    ///
    /// # Safety
    /// The caller must ensure the new mapping and permissions preserve the
    /// validity and aliasing requirements of all live Rust references.
    /// Cache attributes must be appropriate for the physical resource and
    /// compatible with other mappings of the same physical memory.
    pub unsafe fn map_physical_page(
        &mut self,
        virt_addr_raw: u64,
        phys_addr_raw: u64,
        flags: PageTableFlags,
        frame_allocator: &mut BootInfoFrameAllocator,
    ) -> Result<(), MapPhysicalPageError> {
        let virt_addr: VirtAddr = VirtAddr::new(virt_addr_raw);
        // Require an exact page start. An address with an offset inside the
        // page returns an error carrying that address, rather than rounding
        // down and creating a mapping at a different virtual address.
        let page: Page<Size4KiB> = Page::from_start_address(virt_addr)
            .map_err(|_| UnalignedVirtualAddress(virt_addr_raw))?;

        // Require an exact physical frame start as well. Constructing this
        // frame descriptor neither allocates target RAM nor accesses the NIC.
        // Both alignment checks finish before `map_to` changes page tables.
        let phys_frame: PhysFrame = PhysFrame::from_start_address(PhysAddr::new(phys_addr_raw))
            .map_err(|_| UnalignedPhysicalAddress(phys_addr_raw))?;

        let flush = unsafe {
            // Connect `page` to `phys_frame` using the caller's flags.
            // Only missing page tables are allocated through `frame_allocator`.
            // SAFETY: the caller of this unsafe method must uphold the mapping
            // validity, aliasing, and cache-policy contract documented above.
            self.page_table
                .map_to(page, phys_frame, flags, frame_allocator)
                .map_err(MappingFailed)?
        };

        // The CPU caches recent virtual->physical translations in the TLB
        // (Translation Lookaside Buffer). After changing the page tables, we
        // must invalidate the stale cached entry so future accesses use the new
        // mapping we just installed.
        flush.flush();
        Ok(())
    }

    /// Looks up which physical address a virtual address currently maps to.
    ///
    /// This walks the active page tables in software, the same way the CPU
    /// does on a TLB miss (level 4 -> 3 -> 2 -> 1). It only reads page-table
    /// entries: no mapping is changed and the target memory is not accessed.
    ///
    /// Returns `None` if any level has no present entry (unmapped). Returns
    /// `Some(phys)` including the offset within the page, so the result works
    /// for any address, not only page starts. Huge pages (2 MiB / 1 GiB) are
    /// handled as well.
    ///
    /// # Panics
    /// Panics if `virt_addr_raw` is not canonical (rejected by `VirtAddr::new`).
    pub fn virt_to_phys(&self, virt_addr_raw: u64) -> Option<u64> {
        self.page_table
            .translate_addr(VirtAddr::new(virt_addr_raw))
            .map(|x| x.as_u64())
    }

    /// Looks up the final page-table entry that maps a virtual address.
    ///
    /// Walks the same L4 -> L3 -> L2 -> L1 path as `virt_to_phys`, and is
    /// equally read-only, but returns more than the physical address: the
    /// mapped frame (whose variant tells the page size: 4 KiB, 2 MiB or
    /// 1 GiB), the offset inside that frame, and the flags of the entry
    /// where the walk ended. For a huge page the walk stops early (at L2 for
    /// 2 MiB, at L3 for 1 GiB), so `flags` are that level's entry flags.
    ///
    /// This is what tells us how an existing mapping was created, for
    /// example whether the bootloader's direct map of the NIC has the
    /// cache-control bits (`NO_CACHE` = PCD, `WRITE_THROUGH` = PWT) set.
    ///
    /// # Errors
    /// `NotMapped` if some level has no present entry. `InvalidFrameAddress`
    /// if an entry points to a physical address that is not a valid frame.
    ///
    /// # Panics
    /// Panics if `virt_addr_raw` is not canonical (rejected by `VirtAddr::new`).
    pub fn look_up_mapping(&self, virt_addr_raw: u64) -> Result<MappingInfo, LookupError> {
        // Convert the x86_64 crate's result into this module's own types,
        // so callers do not depend on `TranslateResult` directly.
        match self.page_table.translate(VirtAddr::new(virt_addr_raw)) {
            TranslateResult::Mapped {
                frame,
                offset,
                flags,
            } => Ok(MappingInfo {
                frame,
                offset,
                flags,
            }),
            TranslateResult::NotMapped => Err(LookupError::NotMapped),
            TranslateResult::InvalidFrameAddress(_) => Err(LookupError::InvalidFrameAddress),
        }
    }

    pub fn update_flags(
        &mut self,
        virt_addr_raw: u64,
        flags: PageTableFlags,
    ) -> Result<(), UpdateFlagsError> {
        let virt_addr: VirtAddr = VirtAddr::new(virt_addr_raw);
        let page: Page<Size2MiB> = Page::containing_address(virt_addr);

        let flush = unsafe {
            self.page_table
                .update_flags(page, flags)
                .map_err(|_| UpdateFlagsError::UpdateFailed)?
        };

        flush.flush();
        Ok(())
    }
}

/// Failures while mapping a caller-selected physical frame.
#[derive(Debug)]
pub enum MapPhysicalPageError {
    /// The virtual address is not a 4 KiB page start.
    /// Preserve the supplied address for diagnostic logging.
    UnalignedVirtualAddress(u64),

    /// The physical address is not a 4 KiB frame start.
    UnalignedPhysicalAddress(u64),

    /// Preserve the mapper's failure, such as an existing mapping
    /// or insufficient frames for additional page tables.
    MappingFailed(MapToError<Size4KiB>),
}

/// The final page-table entry found for a virtual address.
#[derive(Debug)]
pub struct MappingInfo {
    /// The physical frame the entry points to. Its variant
    /// (`Size4KiB` / `Size2MiB` / `Size1GiB`) is the page size, so a huge
    /// page reports the start of the whole 2 MiB or 1 GiB frame.
    pub frame: MappedFrame,

    /// Byte offset of the looked-up address inside `frame`.
    /// `frame` start + `offset` is the physical address `virt_to_phys` returns.
    pub offset: u64,

    /// Flags of the last entry in the walk (PRESENT, WRITABLE, NO_CACHE,
    /// WRITE_THROUGH, HUGE_PAGE, ...). These, together with PAT and MTRR
    /// state, decide the access permissions and memory type of the page.
    pub flags: PageTableFlags,
}

/// Reasons a page-table walk did not reach a usable frame.
#[derive(Debug)]
pub enum LookupError {
    /// Some level of the walk has no present entry: the address is unmapped.
    NotMapped,

    /// An entry points to a physical address that is not a valid frame
    /// start for its page size (a corrupted or unexpected page table).
    InvalidFrameAddress,
}

#[derive(Debug)]
pub enum UpdateFlagsError {
    UpdateFailed,
}
