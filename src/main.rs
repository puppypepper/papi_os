#![feature(abi_x86_interrupt)]
#![no_std] // don't link the Rust standard library
#![no_main] // disable all Rust-level entry points
#![allow(dead_code)]

extern crate alloc;

use crate::arch::x86_64::gdt::init_gdt;
use crate::arch::x86_64::hlt_loop;
use crate::arch::x86_64::interrupts::init_idt;
use crate::arch::x86_64::pci::{
    is_memory_bar, memory_bar_address_type, memory_bar_base_address, scan_pci_bus, BarAddressType,
    PciDeviceConfig,
};
use crate::arch::x86_64::pic::init_pics;
use crate::memory::{init_heap, BootInfoFrameAllocator, PageMapper, PhysicalMemoryOffest};
use crate::task::executor::btree_map_executor::BTreeMapExecutor;
use crate::task::{sample_async_task1, sample_async_task3, Task};
use alloc::boxed::Box;
use alloc::vec::Vec;
use bootloader::{entry_point, BootInfo};
use core::panic::PanicInfo;
use x86_64::structures::paging::{FrameAllocator, PageTableFlags};

// `entry_point!` generates the `_start` symbol with the ABI expected by the
// bootloader and passes startup information as `&'static BootInfo`.
entry_point!(kernel_main);

fn kernel_main(boot_info: &'static BootInfo) -> ! {
    init_gdt();
    init_idt();
    init_pics();

    // Inspect the physical memory layout that the bootloader handed to us.
    memory::print_memory_map(&boot_info.memory_map);

    // Build a simple allocator that hands out 4 KiB physical frames from
    // regions marked `Usable` in the bootloader's memory map.
    let mut frame_allocator = unsafe { BootInfoFrameAllocator::init(&boot_info.memory_map) };

    // The bootloader mapped physical memory into the kernel's virtual address
    // space at a fixed offset and reports that offset through `BootInfo`.
    // From this point on, paging code can translate:
    //
    //     virtual address = physical address + physical_memory_offset
    // That is what lets the kernel access page tables and other physical
    // memory-backed structures through normal virtual addresses.
    let physical_memory_offset = PhysicalMemoryOffest::new(boot_info.physical_memory_offset);
    serial_println!(
        "physical memory offset: {:#018x}",
        &physical_memory_offset.as_u64()
    );

    // `PageMapper` is the facade for "the currently active paging state".
    // Creating it means: find the page tables that are already active on the
    // CPU and wrap them in an object that later code can use to add or inspect
    // mappings.
    let mut page_mapper: PageMapper =
        unsafe { memory::page_mapper::init_page_mapper(&physical_memory_offset) };

    // `alloc`-based types such as `Box` are not usable yet. The global
    // allocator object exists, but its heap arena is still empty until
    // `init_heap(...)` maps the heap range and hands that range to the
    // allocator.
    // let boxed = Box::new(0);
    // serial_println!("Box: {:?}", boxed);

    init_heap(&mut frame_allocator, &mut page_mapper);

    // Enable hardware interrupts only after the GDT, IDT, and PIC are ready.
    x86_64::instructions::interrupts::enable();

    // PCI base class 0x02 identifies network controllers.
    let pci_device_configs: Vec<PciDeviceConfig> = scan_pci_bus();
    let network_device_option: Option<&PciDeviceConfig> =
        pci_device_configs.iter().find(|x| x.class == 0x02);
    match network_device_option {
        Some(network_device_option) => {
            let nic_bar0: u32 = network_device_option.read_bar0();

            serial_println!(
                "NIC BAR0: {:#010x}, memory={}",
                nic_bar0,
                is_memory_bar(nic_bar0),
            );

            let nic_mmio_phys: u64;
            match memory_bar_address_type(nic_bar0) {
                Ok(BarAddressType::Bit32) => {
                    // A 32-bit memory BAR holds the whole base address in
                    // this one word. Widen it to u64 losslessly because
                    // paging APIs take 64-bit physical addresses.
                    nic_mmio_phys = u64::from(memory_bar_base_address(nic_bar0));
                    serial_println!("NIC MMIO phys: {:#018x}", nic_mmio_phys);
                }
                Ok(BarAddressType::Bit64) => {
                    // The upper 32 bits live in BAR1 (config offset 0x14),
                    // so BAR0 alone is an incomplete address.
                    panic!("NIC BAR0 is a 64-bit memory BAR; reading BAR1 is not supported yet");
                }
                Err(e) => {
                    // An I/O BAR or an unsupported memory type encoding must
                    // not be mapped as MMIO. The panic handler prints `e`.
                    panic!("NIC BAR0 is not a usable memory BAR: {:?}", e);
                }
            }

            // The bootloader's `map_physical_memory` feature maps physical
            // memory at `physical_memory_offset` (a direct map). Check whether
            // that direct map already reaches the NIC's MMIO address:
            // - Some(phys): a second (alias) mapping of the NIC registers
            //   already exists, created with normal cacheable attributes.
            // - None: no alias exists at that address in the direct map.
            // The alias exists, so we reuse it and make it uncached below.
            let nic_direct_map_virt: u64 = physical_memory_offset.as_u64() + nic_mmio_phys;
            let nic_direct_map_phys = page_mapper.virt_to_phys(nic_direct_map_virt);
            // `virt_to_phys` returns a plain u64, and `{:?}` would print it in
            // decimal. Unwrap the Option here so the address prints in hex.
            match nic_direct_map_phys {
                Some(phys) => {
                    serial_println!(
                        "NIC direct-map alias: virt={:#018x} -> phys={:#018x}",
                        nic_direct_map_virt,
                        phys
                    );
                }
                None => {
                    serial_println!(
                        "NIC direct-map alias: virt={:#018x} -> not mapped",
                        nic_direct_map_virt
                    );
                }
            }

            // Before: the direct map is for RAM, so expect WB (PWT/PCD clear).
            let entry = page_mapper.look_up_mapping(nic_direct_map_virt);
            serial_println!("{:?}", entry);

            // Device registers must not be cached, or reads may return stale values.
            // PCD + PWT select PAT index 3 = UC with the default PAT table.
            // WRITABLE: later PRs write NIC registers.
            // This is a 2 MiB huge page, so the whole 2 MiB becomes UC.
            // OK on QEMU because this range is PCI MMIO with no RAM.
            let mmio_flags = PageTableFlags::PRESENT
                | PageTableFlags::WRITABLE
                | PageTableFlags::NO_CACHE
                | PageTableFlags::WRITE_THROUGH;
            page_mapper
                .update_flags(nic_direct_map_virt, mmio_flags)
                .expect("failed to update flags");
            serial_println!("Flags updated");

            // After: PCD and PWT should be set.
            let entry = page_mapper.look_up_mapping(nic_direct_map_virt);
            serial_println!("{:?}", entry);

            // STATUS register offset from BAR0 (Intel 8254x SDM register list).
            let status_offset = 0x0000_0000_0000_0008;
            let addr = nic_direct_map_virt + status_offset;
            // Registers are 32-bit; volatile so the compiler never drops or merges the read.
            // SAFETY: addr is inside the NIC register block, mapped UC above, and 4-byte aligned.
            let status = unsafe { core::ptr::read_volatile(addr as *const u32) };
            // bit0 FD (full duplex), bit1 LU (link up), bits7..6 SPEED (0b10 = 1000 Mb/s).
            serial_println!("status: {:#010x}", status);
            let ral0_offset = 0x0000_0000_0000_5400;
            let ral0_addr = nic_direct_map_virt + ral0_offset;
            let ral0 = unsafe { core::ptr::read_volatile(ral0_addr as *const u32) };
            serial_println!("ral0: {:#010x}", ral0);
            let rah0_offset = 0x0000_0000_0000_5404;
            let rah0_addr = nic_direct_map_virt + rah0_offset;
            let rah0 = unsafe { core::ptr::read_volatile(rah0_addr as *const u32) };
            serial_println!("rah0: {:#010x}", rah0);

            serial_println!("{:02x}:{:02x}:{:02x}:{:02x}:{:02x}:{:02x}",
                (ral0 >> 0) as u8,
                (ral0 >> 8) as u8,
                (ral0 >> 16) as u8,
                (ral0 >> 24) as u8,
                (rah0 >> 0) as u8,
                (rah0 >> 8) as u8,
            );
        }
        None => {
            serial_println!("No network device found.");
        }
    }

    // Allocate a few frames as a smoke test and log their physical addresses.
    for _ in 0..5 {
        if let Some(frame) = frame_allocator.allocate_frame() {
            serial_println!("allocated frame: {:#018x}", frame.start_address().as_u64());
        }
    }

    let demo_virt_addr_raw: u64 = 0x4444_4444_0000;
    page_mapper.map_page(demo_virt_addr_raw, &mut frame_allocator);
    let vptr = demo_virt_addr_raw as *mut u64;
    unsafe {
        let val: u64 = 0x_f021_f077_f065_f04e;
        *vptr = val;
        serial_println!("val:  {:#018x}", val);
        serial_println!("vptr: {:#018x}", *vptr);
    }

    // Minimal heap smoke test: if `Box::new(...)` succeeds and we can read the
    // stored value back, then the kernel heap mapping plus the global allocator
    // initialization are at least working for a simple allocation.
    let boxed = Box::new(1);
    serial_println!("Box: {:?}", boxed);

    vga_buffer::print_something();

    serial_println!("kernel booted");
    serial_println!("hello from serial");

    // `int3` instruction triggers breakpoint exception on x86_64.
    // unsafe {
    //     asm!("int3");
    // }

    let mut executor = BTreeMapExecutor::new();
    let task1 = Task::new(sample_async_task1());
    let task3 = Task::new(sample_async_task3());
    executor.spawn_task(task1);
    executor.spawn_task(task3);
    executor.run();

    hlt_loop()
}

/// This function is called on panic.
#[panic_handler]
fn panic(info: &PanicInfo) -> ! {
    serial_println!();
    serial_println!("================ PANIC ================");
    serial_println!("{}", info);

    hlt_loop()
}

mod arch;
mod memory;
mod serial;
mod task;
mod vga_buffer;
