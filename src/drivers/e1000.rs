// Minimal Intel 82540EM (e1000) driver: MMIO register access only.
// Register offsets and bits come from the Intel 8254x Software Developer's Manual.

// Register offsets from BAR0. Every register is 32 bits wide.
const STATUS: u64 = 0x0008;
const RAL0: u64 = 0x5400; // Receive Address Low: MAC bytes 0..3
const RAH0: u64 = 0x5404; // Receive Address High: MAC bytes 4..5 + AV

// STATUS bits.
const STATUS_FD: u32 = 1 << 0; // full duplex
const STATUS_LU: u32 = 1 << 1; // link up
const STATUS_SPEED_SHIFT: u32 = 6; // bits 7..6

// RAH0 bit 31: the address in RAL0/RAH0 is valid.
const RAH_AV: u32 = 1 << 31;

pub struct E1000 {
    // Virtual address of BAR0 (start of the 128 KiB register block).
    mmio_base: u64,
}

impl E1000 {
    /// # Safety
    /// `mmio_base` must be the virtual address of the NIC's BAR0 register
    /// block, mapped uncached (UC) and kept mapped while this value is used.
    pub unsafe fn new(mmio_base: u64) -> Self {
        Self { mmio_base }
    }

    // Registers are 32-bit; volatile so the compiler never drops or merges the read.
    fn read_reg(&self, offset: u64) -> u32 {
        // SAFETY: `new` guarantees the UC mapping; offsets are 4-byte aligned
        // constants inside the register block.
        unsafe { core::ptr::read_volatile((self.mmio_base + offset) as *const u32) }
    }

    pub fn status(&self) -> u32 {
        self.read_reg(STATUS)
    }

    pub fn link_up(&self) -> bool {
        self.status() & STATUS_LU != 0
    }

    pub fn full_duplex(&self) -> bool {
        self.status() & STATUS_FD != 0
    }

    // SPEED: 0b00 = 10, 0b01 = 100, 0b10/0b11 = 1000 Mb/s.
    pub fn speed_mbps(&self) -> u32 {
        match (self.status() >> STATUS_SPEED_SHIFT) & 0b11 {
            0b00 => 10,
            0b01 => 100,
            _ => 1000,
        }
    }

    // The 48-bit MAC does not fit in one register: RAL0 holds bytes 0..3,
    // RAH0 bytes 4..5. Both are little-endian, so the lowest byte comes first.
    // Returns None if the AV (address valid) bit is clear.
    pub fn mac_address(&self) -> Option<[u8; 6]> {
        let ral = self.read_reg(RAL0);
        let rah = self.read_reg(RAH0);
        if rah & RAH_AV == 0 {
            return None;
        }
        let l = ral.to_le_bytes();
        let h = rah.to_le_bytes();
        Some([l[0], l[1], l[2], l[3], h[0], h[1]])
    }
}
