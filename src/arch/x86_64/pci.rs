use crate::serial_println;
use alloc::vec::Vec;
use x86_64::instructions::port::Port;

const MAX_BUS: u8 = 255;
const MAX_DEVICE: u8 = 31;
const MAX_FUNC: u8 = 7;

const CONFIG_ADDRESS: u16 = 0x0CF8;
const CONFIG_DATA: u16 = 0x0CFC;

#[allow(dead_code)]
pub struct PciDeviceConfig {
    vendor_id: u16,
    device_id: u16,
    pub class: u8,
    subclass: u8,
    header_type: u8,
    pub bus: u8,
    pub device: u8,
    pub func: u8,
}

impl PciDeviceConfig {
    pub fn read_bar0(&self) -> u32 {
        // `0x10` is the byte offset of BAR0, it is defined by the PCI spec.
        read_config(self.bus, self.device, self.func, 0x10)
    }
}

pub fn scan_pci_bus() -> Vec<PciDeviceConfig> {
    let mut pci_device_configs: Vec<PciDeviceConfig> = Vec::new();
    for bus in 0..=MAX_BUS {
        for device in 0..=MAX_DEVICE {
            for func in 0..=MAX_FUNC {
                let data_0: u32 = read_config(bus, device, func, 0x00);

                let vendor_id: u16 = (data_0 & 0x0000_FFFF) as u16;
                if vendor_id == 0xFFFF {
                    continue;
                }
                let device_id: u16 = (data_0 >> 16) as u16;

                let data_8: u32 = read_config(bus, device, func, 0x08);
                let class: u8 = (data_8 >> 24) as u8;
                let subclass: u8 = (data_8 >> 16 & 0x00FF) as u8;

                let data_c: u32 = read_config(bus, device, func, 0x0c);
                let header_type: u8 = (data_c >> 16 & 0x00FF) as u8;

                let config = PciDeviceConfig {
                    vendor_id,
                    device_id,
                    class,
                    subclass,
                    header_type,
                    bus,
                    device,
                    func,
                };
                pci_device_configs.push(config);

                serial_println!(
    "[PCI] {:02x}:{:02x}.{} vendor={:#06x} device={:#06x} class={:#04x} sub={:#04x}",
    bus, device, func, vendor_id, device_id, class, subclass
);
            }
        }
    }
    pci_device_configs
}

fn read_config(bus: u8, device: u8, func: u8, offset: u8) -> u32 {
    let mut address_port: Port<u32> = Port::new(CONFIG_ADDRESS);
    let mut data_port: Port<u32> = Port::new(CONFIG_DATA);

    // build Port IO data
    let address: u32 = 0x8000_0000
        | ((bus as u32) << 16)
        | ((device as u32) << 11)
        | ((func as u32) << 8)
        | ((offset as u32) & 0x0000_00FC);

    // write to address port
    unsafe {
        address_port.write(address);
    };

    // read from data port
    let port_data: u32;
    unsafe {
        port_data = data_port.read();
    }

    port_data
}

/// Returns true if a raw PCI BAR describes memory space (MMIO).
///
/// BAR stands for Base Address Register. It is a PCI configuration-space
/// register that records the base address and attributes of a device resource,
/// such as the NIC's control-register region, in memory or I/O address space.
///
/// Bit 0 selects the address space: 0 means memory, and 1 means I/O ports.
/// The mask `0x1` keeps only bit 0, so a zero result identifies a memory BAR.
/// For a 64-bit BAR, pass its lower 32-bit word, which contains these attributes.
///
/// This checks the address-space type only. A zero value also returns true,
/// even if no resource is implemented or assigned. Extracting the base address
/// and mapping the MMIO region into virtual memory are separate steps.
pub fn is_memory_bar(val: u32) -> bool {
    val & 0x0000_0001 == 0
}

pub fn memory_bar_base_address(val: u32) -> u32 {
    val & 0xFFFF_FFF0
}

pub fn memory_bar_address_type(val: u32) -> Result<BarAddressType, MemoryBarError> {
    if !is_memory_bar(val) {
        return Err(MemoryBarError::NotMemoryBar);
    }

    let type_shifted = (val & 0x0000_0006) >> 1;
    match type_shifted {
        0 => Ok(BarAddressType::Bit32),
        2 => Ok(BarAddressType::Bit64),
        _ => Err(MemoryBarError::UnsupportedAddressType),
    }
}

#[derive(Debug)]
pub enum BarAddressType {
    Bit32,
    Bit64,
}

#[derive(Debug)]
pub enum MemoryBarError {
    NotMemoryBar,
    UnsupportedAddressType,
}
