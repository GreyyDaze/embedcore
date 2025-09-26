// Enhanced ESP32 parser - FIXED: Proper SPI CS pin detection and hierarchy
import fs from 'fs'
import path from 'path'
import { Topology, createEmptyTopology, ComponentNode, ConnectionEdge } from '../../shared/schemas'

interface SPIDeviceUsage {
  deviceName: string
  csPin: string
  clockSpeed: number
  mode: number
  lineNumber?: number
}

interface SPIUsage {
  devices: SPIDeviceUsage[]
}

interface PinUsage {
  pin: string
  devices: Array<{
    name: string
    type: 'GPIO' | 'SPI_CS' | 'UART_TX' | 'UART_RX'
    mode?: string
    lineNumber?: number
    context?: string
    spiConfig?: SPIDeviceUsage
  }>
}

interface I2CUsage {
  address: string
  devices: Array<{
    name: string
    lineNumber?: number
  }>
}

function scanFiles(dir: string, exts: string[]): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...scanFiles(p, exts))
    else if (exts.some((e) => entry.name.toLowerCase().endsWith(e))) out.push(p)
  }
  return out
}

export function parseEsp32Project(rootDir: string): Topology {
  const topology = createEmptyTopology()
  const { components, connections } = topology

  // Data structures
  const pinUsages: Record<string, PinUsage> = {}
  const spiUsage: SPIUsage = { devices: [] }
  const i2cUsages: Record<string, I2CUsage> = {}
  const pinStates: Record<string, number> = {}
  const detectedBuses = new Set<string>()

  // ESP32 pin mappings
  const esp32PinMap: Record<string, string> = {
    'GPIO_NUM_0': '0', 'GPIO_NUM_1': '1', 'GPIO_NUM_2': '2', 'GPIO_NUM_3': '3',
    'GPIO_NUM_4': '4', 'GPIO_NUM_5': '5', 'GPIO_NUM_15': '15', 'GPIO_NUM_18': '18',
    'GPIO_NUM_19': '19', 'GPIO_NUM_21': '21', 'GPIO_NUM_22': '22', 'GPIO_NUM_23': '23'
  }

  // Parse source files
  const files = scanFiles(rootDir, ['.c', '.h', '.cpp', '.hpp'])
  for (const fp of files) {
    const src = fs.readFileSync(fp, 'utf8')
    const lines = src.split('\n')

    // Detect bus usage
    detectBusUsage(src, detectedBuses)
    
    // ENHANCED: Detect SPI device configurations first
    detectSPIDeviceConfigs(src, spiUsage, esp32PinMap)
    
    // Detect GPIO usage (enhanced with SPI context)
    detectGPIOUsageEnhanced(lines, pinUsages, esp32PinMap, spiUsage)
    
    // Detect I2C devices  
    detectI2CDevices(src, i2cUsages)
    
    // Extract pin states
    extractPinStates(src, pinStates, esp32PinMap)
  }

  // Create MCU
  components.push({ id: 'MCU', name: 'ESP32', type: 'MCU', pins: [], metadata: {} })

  // Create bus nodes
  createBusNodes(detectedBuses, components, connections, i2cUsages)
  
  // ENHANCED: Create SPI hierarchy with proper CS pin detection
  createSPIHierarchy(spiUsage, pinUsages, components, connections, pinStates)
  
  // Create GPIO hierarchy (for non-SPI pins)
  createGPIOHierarchy(pinUsages, components, connections, pinStates)
  
  // Create I2C device topology
  createI2CDeviceTopology(i2cUsages, components, connections)

  return { components, connections }
}

function detectBusUsage(src: string, detectedBuses: Set<string>) {
  const busPatterns = [
    { pattern: /spi_bus_initialize|spi_device_interface_config/, bus: 'SPI' },
    { pattern: /i2c_master_|i2c_driver_install/, bus: 'I2C' },  
    { pattern: /uart_config|uart_driver_install/, bus: 'UART' },
    { pattern: /gpio_set_direction|gpio_set_level/, bus: 'GPIO' }
  ]

  busPatterns.forEach(({ pattern, bus }) => {
    if (pattern.test(src)) {
      detectedBuses.add(bus)
    }
  })
}

// ENHANCED: Detect SPI device configurations
function detectSPIDeviceConfigs(src: string, spiUsage: SPIUsage, esp32PinMap: Record<string, string>) {
  // Find SPI device config structs with their names and CS pins
  const configPattern = /spi_device_interface_config_t\s+(\w+)\s*=\s*{([\s\S]*?)};/g
  let configMatch
  
  while ((configMatch = configPattern.exec(src)) !== null) {
    const [, configName, configBody] = configMatch
    
    // Extract CS pin from config
    const csPinMatch = configBody.match(/\.spics_io_num\s*=\s*(GPIO_NUM_\d+)/)
    const clockMatch = configBody.match(/\.clock_speed_hz\s*=\s*(\d+)/)
    const modeMatch = configBody.match(/\.mode\s*=\s*(\d+)/)
    
    if (csPinMatch) {
      const csPin = esp32PinMap[csPinMatch[1]] || csPinMatch[1].replace('GPIO_NUM_', '')
      const clockSpeed = clockMatch ? parseInt(clockMatch[1]) : 1000000
      const mode = modeMatch ? parseInt(modeMatch[1]) : 0
      
      // Try to infer device name from config variable name
      let deviceName = 'SPI Device'
      if (/display/i.test(configName)) deviceName = 'Display SPI Device'
      else if (/sensor/i.test(configName)) deviceName = 'Sensor SPI Device'
      else if (/flash/i.test(configName)) deviceName = 'Flash SPI Device'
      else if (/adc/i.test(configName)) deviceName = 'ADC SPI Device'
      else if (/sd/i.test(configName)) deviceName = 'SD Card SPI Device'
      else deviceName = `${configName.toUpperCase()} SPI Device`
      
      spiUsage.devices.push({
        deviceName,
        csPin,
        clockSpeed,
        mode
      })
    }
  }
  
  // Also look for direct CS pin assignments in #define
  const defineCSPattern = /#define\s+\w*CS\w*\s+(GPIO_NUM_\d+)/gi
  let defineMatch
  
  while ((defineMatch = defineCSPattern.exec(src)) !== null) {
    const csPin = esp32PinMap[defineMatch[1]] || defineMatch[1].replace('GPIO_NUM_', '')
    
    // Check if this CS pin is already tracked
    const existingDevice = spiUsage.devices.find(d => d.csPin === csPin)
    if (!existingDevice) {
      spiUsage.devices.push({
        deviceName: 'SPI Device',
        csPin,
        clockSpeed: 1000000,
        mode: 0
      })
    }
  }
}

// ENHANCED: Detect GPIO usage with SPI context awareness
function detectGPIOUsageEnhanced(lines: string[], pinUsages: Record<string, PinUsage>, esp32PinMap: Record<string, string>, spiUsage: SPIUsage) {
  lines.forEach((line, idx) => {
    const directionMatch = line.match(/gpio_set_direction\s*\(\s*(GPIO_NUM_\d+)\s*,\s*(GPIO_MODE_\w+)\s*\)/)
    if (directionMatch) {
      const [, pinToken, mode] = directionMatch
      const pin = esp32PinMap[pinToken] || pinToken.replace('GPIO_NUM_', '')
      
      if (!pinUsages[pin]) {
        pinUsages[pin] = { pin, devices: [] }
      }
      
      // Check if this pin is used as SPI CS
      const spiDevice = spiUsage.devices.find(d => d.csPin === pin)
      
      let deviceType: 'GPIO' | 'SPI_CS' | 'UART_TX' | 'UART_RX' = 'GPIO'
      let deviceName = `GPIO Device ${pinUsages[pin].devices.length + 1}`
      
      if (spiDevice) {
        deviceType = 'SPI_CS'
        deviceName = spiDevice.deviceName
      } else {
        // Infer from context for non-SPI pins
        const context = lines.slice(Math.max(0, idx - 2), idx + 3).join(' ')
        if (/LED|led/i.test(context)) {
          deviceName = 'LED Device'
        } else if (/RELAY|relay/i.test(context)) {
          deviceName = 'Relay Device'
        } else if (/BUTTON|button/i.test(context)) {
          deviceName = 'Button Device'
        }
      }
      
      pinUsages[pin].devices.push({
        name: deviceName,
        type: deviceType,
        mode: mode.replace('GPIO_MODE_', ''),
        lineNumber: idx + 1,
        spiConfig: spiDevice
      })
    }
  })
}

function detectI2CDevices(src: string, i2cUsages: Record<string, I2CUsage>) {
  const addressPatterns = [
    /int\s+\w*i2c\w*\s*=\s*(0x[0-9a-fA-F]+|\d+)/gi,
    /i2c_master_write_to_device\s*\([^,]*,\s*(0x[0-9a-fA-F]+|\d+)/gi
  ]
  
  addressPatterns.forEach(pattern => {
    let match
    while ((match = pattern.exec(src)) !== null) {
      let addr = match[1]
      if (!addr.startsWith('0x')) {
        addr = `0x${parseInt(addr).toString(16).padStart(2, '0')}`
      }
      
      if (!i2cUsages[addr]) {
        i2cUsages[addr] = { address: addr, devices: [] }
      }
      
      i2cUsages[addr].devices.push({
        name: `I2C Device ${i2cUsages[addr].devices.length + 1}`
      })
    }
  })
}

function extractPinStates(src: string, pinStates: Record<string, number>, esp32PinMap: Record<string, string>) {
  const setLevelMatches = src.match(/gpio_set_level\s*\(\s*(GPIO_NUM_\d+)\s*,\s*([01])\s*\)/g) || []
  
  setLevelMatches.forEach(match => {
    const levelMatch = match.match(/gpio_set_level\s*\(\s*(GPIO_NUM_\d+)\s*,\s*([01])\s*\)/)
    if (levelMatch) {
      const [, pinToken, state] = levelMatch
      const pin = esp32PinMap[pinToken] || pinToken.replace('GPIO_NUM_', '')
      pinStates[pin] = parseInt(state)
    }
  })
}

function createBusNodes(detectedBuses: Set<string>, components: ComponentNode[], connections: ConnectionEdge[], i2cUsages: Record<string, I2CUsage>) {
  detectedBuses.forEach(busType => {
    if (busType === 'SPI') {
      const spiRegisters = [
        { name: 'SPI_CTRL', address: '0x3FF42008', bits: 32, value: 0 },
        { name: 'SPI_CTRL1', address: '0x3FF4200C', bits: 32, value: 0 },
        { name: 'SPI_CLOCK', address: '0x3FF42014', bits: 32, value: 0 }
      ]
      
      components.push({
        id: 'SPI',
        name: 'SPI Bus',
        type: 'SPI',
        pins: ['18', '19', '23'], // MISO, MOSI, SCLK
        metadata: { registers: spiRegisters }
      })
      
      connections.push({ source: 'SPI', target: 'MCU', label: 'SPI Bus', metadata: {} })
      
    } else if (busType === 'I2C') {
      const hasAddressConflicts = Object.values(i2cUsages).some(usage => usage.devices.length > 1)
      const conflictAddresses = Object.keys(i2cUsages).filter(addr => i2cUsages[addr].devices.length > 1)
      
      const i2cRegisters = [
        { name: 'I2C_SCL_LOW_PERIOD', address: '0x60013000', bits: 14, value: 0 },
        { name: 'I2C_CTR', address: '0x60013020', bits: 32, value: 0 }
      ]
      
      components.push({
        id: 'I2C',
        name: 'I2C Bus',
        type: 'I2C',
        pins: ['21', '22'],
        metadata: {
          registers: i2cRegisters,
          registerEditingBlocked: hasAddressConflicts,
          addressConflicts: conflictAddresses
        }
      })
      
      connections.push({ source: 'I2C', target: 'MCU', label: 'I2C Bus', metadata: {} })
      
    } else if (busType === 'GPIO') {
      components.push({
        id: 'GPIO',
        name: 'GPIO Controller',
        type: 'GPIO',
        pins: [],
        metadata: {}
      })
      
      connections.push({ source: 'GPIO', target: 'MCU', label: 'GPIO', metadata: {} })
    }
  })
}

// ENHANCED: Create proper SPI hierarchy with CS pins
function createSPIHierarchy(spiUsage: SPIUsage, pinUsages: Record<string, PinUsage>, components: ComponentNode[], connections: ConnectionEdge[], pinStates: Record<string, number>) {
  // Group SPI devices by CS pin to detect conflicts
  const csPinGroups: Record<string, SPIDeviceUsage[]> = {}
  
  spiUsage.devices.forEach(device => {
    if (!csPinGroups[device.csPin]) {
      csPinGroups[device.csPin] = []
    }
    csPinGroups[device.csPin].push(device)
  })
  
  // Create CS pin nodes and SPI devices
  Object.entries(csPinGroups).forEach(([csPin, devices]) => {
    const hasConflict = devices.length > 1
    const pinId = `SPI_PIN_${csPin}`
    
    // Create CS pin node with registers
    const pinRegisters = [
      { name: `SPI_CS${csPin}`, address: `0x3FF44004`, bits: 1, value: pinStates[csPin] || 1 }, // CS starts HIGH
      { name: `GPIO${csPin}_ENABLE`, address: `0x3FF44020`, bits: 1, value: 1 }
    ]
    
    const pinMeta: any = {
      registers: pinRegisters,
      deviceCount: devices.length,
      registerEditingBlocked: hasConflict,
      pinType: 'SPI_CS'
    }
    
    const pinName = hasConflict ? `SPI CS PIN${csPin} (${devices.length} devices)` : `SPI CS PIN${csPin}`
    components.push({
      id: pinId,
      name: pinName,
      type: 'SPI',
      pins: [csPin],
      metadata: pinMeta
    })
    
    // Connect CS pin to SPI bus
    connections.push({
      source: pinId,
      target: 'SPI',
      label: `CS${csPin}`,
      metadata: { hasConflict }
    })
    
    // Create SPI device nodes
    devices.forEach((device, idx) => {
      const deviceId = `SPI_DEV_${csPin}_${idx}`
      
      const deviceMeta: any = {
        csPin,
        clockSpeed: device.clockSpeed,
        mode: device.mode,
        controlledByPin: pinId,
        hasConflict,
        internalRegisters: [
          { name: 'SPI_CONFIG', address: 'DEV_00', bits: 8, value: device.mode },
          { name: 'SPI_STATUS', address: 'DEV_01', bits: 8, value: 0x00 },
          { name: 'SPI_DATA', address: 'DEV_02', bits: 8, value: 0x00 }
        ]
      }
      
      let deviceName = device.deviceName
      if (hasConflict) {
        deviceName += ` (CS CONFLICT)`
      }
      
      components.push({
        id: deviceId,
        name: deviceName,
        type: 'OTHER',
        pins: [csPin],
        bus: 'SPI',
        metadata: deviceMeta
      })
      
      // Connect SPI device to CS pin
      connections.push({
        source: deviceId,
        target: pinId,
        label: 'device',
        metadata: { hasConflict }
      })
    })
  })
}

// Create GPIO hierarchy for non-SPI pins
function createGPIOHierarchy(pinUsages: Record<string, PinUsage>, components: ComponentNode[], connections: ConnectionEdge[], pinStates: Record<string, number>) {
  Object.values(pinUsages).forEach(usage => {
    const { pin, devices } = usage
    
    // Skip pins that are already handled as SPI CS pins
    const hasSPIDevices = devices.some(d => d.type === 'SPI_CS')
    if (hasSPIDevices) return
    
    const hasMultipleDevices = devices.length > 1
    const pinId = `GPIO_PIN_${pin}`
    
    // Create GPIO pin node with registers
    const pinRegisters = [
      { name: `GPIO${pin}_OUT`, address: `0x3FF44004`, bits: 1, value: pinStates[pin] || 0 },
      { name: `GPIO${pin}_ENABLE`, address: `0x3FF44020`, bits: 1, value: 1 }
    ]
    
    const pinMeta: any = {
      registers: pinRegisters,
      deviceCount: devices.length,
      registerEditingBlocked: hasMultipleDevices,
      pinType: 'GPIO'
    }
    
    const pinName = hasMultipleDevices ? `GPIO PIN${pin} (${devices.length} devices)` : `GPIO PIN${pin}`
    components.push({
      id: pinId,
      name: pinName,
      type: 'GPIO',
      pins: [pin],
      metadata: pinMeta
    })
    
    connections.push({
      source: pinId,
      target: 'GPIO',
      label: `PIN${pin}`,
      metadata: { hasConflict: hasMultipleDevices }
    })
    
    // Create GPIO device nodes
    devices.forEach((device, idx) => {
      const deviceId = `GPIO_DEV_${pin}_${idx}`
      
      const deviceMeta: any = {
        mode: device.mode,
        lineNumber: device.lineNumber,
        controlledByPin: pinId,
        hasConflict: hasMultipleDevices,
        internalRegisters: generateESP32DeviceRegisters(device.name, 'GPIO')
      }
      
      let deviceName = device.name
      if (hasMultipleDevices) {
        deviceName += ` (PIN CONFLICT)`
      }
      
      components.push({
        id: deviceId,
        name: deviceName,
        type: 'OTHER',
        pins: [pin],
        bus: 'GPIO',
        metadata: deviceMeta
      })
      
      connections.push({
        source: deviceId,
        target: pinId,
        label: 'device',
        metadata: { hasConflict: hasMultipleDevices }
      })
    })
  })
}

function createI2CDeviceTopology(i2cUsages: Record<string, I2CUsage>, components: ComponentNode[], connections: ConnectionEdge[]) {
  Object.values(i2cUsages).forEach(usage => {
    const { address, devices } = usage
    const hasAddressConflict = devices.length > 1
    
    devices.forEach((device, idx) => {
      const deviceId = `I2C_DEV_${address}_${idx}`
      const displayName = hasAddressConflict ? `${device.name} (ADDRESS CONFLICT)` : device.name
      
      const deviceMeta: any = {
        address,
        hasAddressConflict,
        deviceIndex: idx + 1,
        totalDevices: devices.length,
        internalRegisters: [
          { name: 'DEVICE_ID', address: '0x00', bits: 8, value: parseInt(address) },
          { name: 'CONFIG_REG', address: '0x01', bits: 8, value: 0x00 },
          { name: 'STATUS_REG', address: '0x02', bits: 8, value: 0x00 }
        ]
      }
      
      components.push({
        id: deviceId,
        name: displayName,
        type: 'OTHER',
        pins: [],
        address,
        bus: 'I2C',
        metadata: deviceMeta
      })
      
      connections.push({
        source: deviceId,
        target: 'I2C',
        label: `${address}${hasAddressConflict ? ` (${idx + 1}/${devices.length})` : ''}`,
        metadata: { hasAddressConflict }
      })
    })
  })
}

function generateESP32DeviceRegisters(deviceName: string, deviceType: string) {
  if (deviceName.includes('LED')) {
    return [
      { name: 'LED_BRIGHTNESS', address: 'DEV_00', bits: 8, value: 255 },
      { name: 'LED_BLINK_RATE', address: 'DEV_01', bits: 8, value: 0 }
    ]
  } else if (deviceName.includes('Relay')) {
    return [
      { name: 'RELAY_STATE', address: 'DEV_00', bits: 1, value: 0 },
      { name: 'RELAY_DELAY', address: 'DEV_01', bits: 16, value: 0 }
    ]
  } else if (deviceName.includes('Button')) {
    return [
      { name: 'BUTTON_DEBOUNCE', address: 'DEV_00', bits: 8, value: 50 },
      { name: 'BUTTON_STATE', address: 'DEV_01', bits: 1, value: 0 }
    ]
  } else if (deviceName.includes('Display')) {
    return [
      { name: 'DISPLAY_BRIGHTNESS', address: 'DEV_00', bits: 8, value: 128 },
      { name: 'DISPLAY_CONTRAST', address: 'DEV_01', bits: 8, value: 64 },
      { name: 'DISPLAY_MODE', address: 'DEV_02', bits: 4, value: 0 }
    ]
  } else if (deviceName.includes('Sensor')) {
    return [
      { name: 'SENSOR_RATE', address: 'DEV_00', bits: 8, value: 10 },
      { name: 'SENSOR_PRECISION', address: 'DEV_01', bits: 4, value: 2 },
      { name: 'SENSOR_DATA', address: 'DEV_02', bits: 16, value: 0 }
    ]
  } else if (deviceName.includes('Flash')) {
    return [
      { name: 'FLASH_SECTOR_SIZE', address: 'DEV_00', bits: 16, value: 4096 },
      { name: 'FLASH_WRITE_ENABLE', address: 'DEV_01', bits: 1, value: 0 },
      { name: 'FLASH_STATUS', address: 'DEV_02', bits: 8, value: 0 }
    ]
  } else if (deviceName.includes('ADC')) {
    return [
      { name: 'ADC_RESOLUTION', address: 'DEV_00', bits: 4, value: 12 },
      { name: 'ADC_VREF', address: 'DEV_01', bits: 16, value: 3300 },
      { name: 'ADC_VALUE', address: 'DEV_02', bits: 16, value: 0 }
    ]
  }
  
  return [
    { name: 'DEV_CTRL', address: 'DEV_00', bits: 8, value: 0x00 }
  ]
}