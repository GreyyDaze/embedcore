// Arduino parser - FIXED: Registers only on pins/buses, proper conflict handling
import fs from 'fs'
import path from 'path'
import { Topology, createEmptyTopology, ComponentNode, ConnectionEdge } from '../../shared/schemas'

interface PinUsage {
  pin: string
  devices: Array<{
    name: string
    type: 'GPIO' | 'SPI' | 'CS'
    originalName: string
    lineNumber?: number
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

export function parseArduinoProject(rootDir: string): Topology {
  const topology = createEmptyTopology()
  const files = scanFiles(rootDir, ['.ino', '.h', '.hpp', '.c', '.cpp'])

  if (files.length === 0) return topology

  const { components, connections } = topology
  const nameToPin: Record<string, string> = {}
  const pinUsages: Record<string, PinUsage> = {}
  const i2cUsages: Record<string, I2CUsage> = {}
  const pinStates: Record<string, number> = {}
  const detectedBuses = new Set<string>()

  // Arduino constants
  Object.assign(nameToPin, {
    'LED_BUILTIN': '13', 'MOSI': '11', 'MISO': '12', 'SCK': '13', 'SS': '10',
    'SDA': 'A4', 'SCL': 'A5', 'A0': '14', 'A1': '15', 'A2': '16', 'A3': '17', 'A4': '18', 'A5': '19'
  })

  for (const fp of files) {
    const src = fs.readFileSync(fp, 'utf8')
    const lines = src.split('\n')

    // Extract pin definitions
    extractPinDefinitions(src, nameToPin)
    
    // Detect bus usage
    detectBusUsage(src, detectedBuses)
    
    // Detect pin usage (not conflicts yet)
    detectPinUsage(lines, nameToPin, pinUsages)
    
    // Detect I2C usage
    detectI2CUsage(src, i2cUsages)
    
    // Extract pin states
    extractPinStates(src, nameToPin, pinStates)
  }

  // Create MCU
  if (!components.find(c => c.id === 'MCU')) {
    components.push({ id: 'MCU', name: 'MCU', type: 'MCU', pins: [], metadata: {} })
  }

  // Create bus nodes with registers
  createBusNodes(detectedBuses, components, connections, i2cUsages)
  
  // Create pin hierarchy with registers on pins
  createPinHierarchy(pinUsages, components, connections, pinStates)
  
  // Create I2C device topology
  createI2CDeviceTopology(i2cUsages, components, connections)

  return { components, connections }
}

function extractPinDefinitions(src: string, nameToPin: Record<string, string>) {
  // #define patterns
  const defineMatches = src.match(/#define\s+([A-Za-z_][A-Za-z0-9_]*)\s+(\d+|A\d+)/g) || []
  defineMatches.forEach(match => {
    const [, name, pin] = match.match(/#define\s+([A-Za-z_][A-Za-z0-9_]*)\s+(\d+|A\d+)/) || []
    if (name && pin) nameToPin[name] = pin
  })

  // const declarations
  const constMatches = src.match(/\b(const\s+)?(int|byte|uint8_t)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\d+|A\d+)\s*;/g) || []
  constMatches.forEach(match => {
    const [, , , name, pin] = match.match(/\b(const\s+)?(int|byte|uint8_t)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\d+|A\d+)\s*;/) || []
    if (name && pin) nameToPin[name] = pin
  })
}

function detectBusUsage(src: string, detectedBuses: Set<string>) {
  const busPatterns = [
    { pattern: /Wire\.begin|Wire\.beginTransmission/, bus: 'I2C' },
    { pattern: /SPI\.begin/, bus: 'SPI' },  
    { pattern: /Serial\.begin/, bus: 'UART' },
    { pattern: /pinMode/, bus: 'GPIO' }
  ]

  busPatterns.forEach(({ pattern, bus }) => {
    if (pattern.test(src)) {
      detectedBuses.add(bus)
    }
  })
}

function detectPinUsage(lines: string[], nameToPin: Record<string, string>, pinUsages: Record<string, PinUsage>) {
  const csPattern = /^(CS|_CS|SPI_CS|CS_|.*_CS|CS\d+|SS|CHIP_SELECT).*$/i

  lines.forEach((line, idx) => {
    // Find pinMode calls
    const pinModeMatch = line.match(/pinMode\s*\(\s*([A-Za-z_][A-Za-z0-9_]*|\d+)\s*,\s*(INPUT|OUTPUT|INPUT_PULLUP)\s*\)/)
    if (pinModeMatch) {
      const [, pinToken, mode] = pinModeMatch
      const resolvedPin = resolvePin(pinToken, nameToPin)
      
      if (resolvedPin) {
        if (!pinUsages[resolvedPin]) {
          pinUsages[resolvedPin] = { pin: resolvedPin, devices: [] }
        }

        // Determine device type
        let deviceType: 'GPIO' | 'SPI' | 'CS' = 'GPIO'
        if (csPattern.test(pinToken)) {
          deviceType = 'CS'
        } else if (['11', '12', '13', '10'].includes(resolvedPin) && csPattern.test(pinToken)) {
          deviceType = 'SPI'
        }

        pinUsages[resolvedPin].devices.push({
          name: generateDeviceName(pinToken, pinUsages[resolvedPin].devices.length),
          type: deviceType,
          originalName: pinToken,
          lineNumber: idx + 1
        })
      }
    }
  })
}

function detectI2CUsage(src: string, i2cUsages: Record<string, I2CUsage>) {
  const i2cMatches = src.match(/Wire\.beginTransmission\s*\(\s*(0x[0-9a-fA-F]+|\d+)\s*\)/g) || []
  
  i2cMatches.forEach(match => {
    const addrMatch = match.match(/Wire\.beginTransmission\s*\(\s*(0x[0-9a-fA-F]+|\d+)\s*\)/)
    if (addrMatch) {
      let addr = addrMatch[1]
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

function extractPinStates(src: string, nameToPin: Record<string, string>, pinStates: Record<string, number>) {
  const writeMatches = src.match(/digitalWrite\s*\(\s*([A-Za-z_][A-Za-z0-9_]*|\d+)\s*,\s*(HIGH|LOW|1|0)\s*\)/g) || []
  
  writeMatches.forEach(match => {
    const writeMatch = match.match(/digitalWrite\s*\(\s*([A-Za-z_][A-Za-z0-9_]*|\d+)\s*,\s*(HIGH|LOW|1|0)\s*\)/)
    if (writeMatch) {
      const [, pinToken, state] = writeMatch
      const resolvedPin = resolvePin(pinToken, nameToPin)
      
      if (resolvedPin) {
        pinStates[resolvedPin] = ['HIGH', '1'].includes(state) ? 1 : 0
      }
    }
  })
}

function createBusNodes(detectedBuses: Set<string>, components: ComponentNode[], connections: ConnectionEdge[], i2cUsages: Record<string, I2CUsage>) {
  detectedBuses.forEach(busType => {
    if (!components.find(c => c.id === busType)) {
      // Buses have registers for peripheral control
      const busRegisters = []
      
      if (busType === 'I2C') {
        // I2C bus registers - check if register editing should be blocked
        const hasAddressConflicts = Object.values(i2cUsages).some(usage => usage.devices.length > 1)
        
        busRegisters.push(
          { name: 'I2C_CONTROL', address: '0x00B8', bits: 8, value: 0x00 },
          { name: 'I2C_STATUS', address: '0x00B9', bits: 8, value: 0x00 },
          { name: 'I2C_DATA', address: '0x00BA', bits: 8, value: 0x00 },
          { name: 'I2C_ADDR', address: '0x00BB', bits: 8, value: 0x00 }
        )
        
        components.push({ 
          id: busType, 
          name: `${busType} Bus`, 
          type: busType, 
          pins: ['A4', 'A5'], 
          metadata: { 
            registers: busRegisters,
            registerEditingBlocked: hasAddressConflicts,
            addressConflicts: hasAddressConflicts ? Object.keys(i2cUsages).filter(addr => i2cUsages[addr].devices.length > 1) : []
          } 
        })
      } else if (busType === 'SPI') {
        busRegisters.push(
          { name: 'SPI_CONTROL', address: '0x004C', bits: 8, value: 0x00 },
          { name: 'SPI_STATUS', address: '0x004D', bits: 8, value: 0x00 },
          { name: 'SPI_DATA', address: '0x004E', bits: 8, value: 0x00 }
        )
        
        components.push({ 
          id: busType, 
          name: `${busType} Bus`, 
          type: busType, 
          pins: ['11', '12', '13'], 
          metadata: { registers: busRegisters } 
        })
      } else {
        components.push({ 
          id: busType, 
          name: `${busType} Bus`, 
          type: busType, 
          pins: [], 
          metadata: {} 
        })
      }
      
      connections.push({ source: busType, target: 'MCU', label: 'bus', metadata: {} })
    }
  })
}

function createPinHierarchy(pinUsages: Record<string, PinUsage>, components: ComponentNode[], connections: ConnectionEdge[], pinStates: Record<string, number>) {
  Object.values(pinUsages).forEach(usage => {
    const { pin, devices } = usage
    const hasMultipleDevices = devices.length > 1
    const isCS = devices.some(d => d.type === 'CS')
    
    // Create pin node with registers
    const pinId = isCS ? `SPI_PIN_${pin}` : `GPIO_PIN_${pin}`
    const pinType = isCS ? 'SPI' : 'GPIO'
    const busTarget = isCS ? 'SPI' : 'GPIO'
    
    // FIXED: Registers go on PIN nodes, with editing blocked if multiple devices
    const pinMeta: any = {
      registers: [{
        name: `${pinType}${pin}`,
        address: `PIN${pin}`,
        bits: 1,
        value: pinStates[pin] || 0
      }],
      deviceCount: devices.length,
      registerEditingBlocked: hasMultipleDevices // Block if multiple devices use same pin
    }

    if (!components.find(c => c.id === pinId)) {
      const pinName = hasMultipleDevices ? `PIN${pin} (${devices.length} devices)` : `PIN${pin}`
      components.push({
        id: pinId,
        name: pinName,
        type: pinType,
        pins: [pin],
        metadata: pinMeta
      })
      connections.push({ 
        source: pinId, 
        target: busTarget, 
        label: `PIN${pin}`, 
        metadata: { hasConflict: hasMultipleDevices } 
      })
    }

    // Create device nodes - NO registers on devices
    devices.forEach((device, idx) => {
      const deviceId = `${pinType}_DEV_${pin}_${device.originalName}_${idx}`
      
      // FIXED: Device metadata should NOT contain registers
      const deviceMeta: any = {
        originalName: device.originalName,
        lineNumber: device.lineNumber,
        controlledByPin: pinId, // Reference to controlling pin
        hasConflict: hasMultipleDevices,
        // Devices can have internal registers but NO MCU pin registers
        internalRegisters: generateDeviceInternalRegisters(device.name, device.type)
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
        bus: isCS ? 'SPI' : 'GPIO',
        metadata: deviceMeta // No MCU registers here!
      })

      // Connect device to pin (hierarchical structure)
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
      
      // FIXED: I2C devices have internal registers, but address conflicts block BUS register editing
      const deviceMeta: any = {
        address,
        hasAddressConflict,
        deviceIndex: idx + 1,
        totalDevices: devices.length,
        // Internal device registers (not MCU I2C peripheral registers)
        internalRegisters: [
          { name: 'DEVICE_CONFIG', address: '0x00', bits: 8, value: 0x00 },
          { name: 'DEVICE_STATUS', address: '0x01', bits: 8, value: 0x00 }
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

function generateDeviceInternalRegisters(deviceName: string, deviceType: string) {
  // Generate appropriate internal registers based on device type
  if (deviceName.includes('LED')) {
    return [
      { name: 'LED_BRIGHTNESS', address: 'INT_00', bits: 8, value: 255 },
      { name: 'LED_MODE', address: 'INT_01', bits: 2, value: 0 }
    ]
  } else if (deviceName.includes('Motor')) {
    return [
      { name: 'MOTOR_SPEED', address: 'INT_00', bits: 8, value: 0 },
      { name: 'MOTOR_DIRECTION', address: 'INT_01', bits: 1, value: 0 }
    ]
  } else if (deviceName.includes('Sensor')) {
    return [
      { name: 'SENSOR_CONFIG', address: 'INT_00', bits: 8, value: 0x00 },
      { name: 'SENSOR_DATA', address: 'INT_01', bits: 16, value: 0 }
    ]
  }
  
  return [
    { name: 'DEVICE_CTRL', address: 'INT_00', bits: 8, value: 0x00 }
  ]
}

function resolvePin(token: string, nameToPin: Record<string, string>): string | null {
  if (/^\d+$/.test(token) || /^A\d+$/.test(token)) return token
  return nameToPin[token] || null
}

function generateDeviceName(originalName: string, deviceIndex: number): string {
  // For numbered pins, use generic names
  if (/^\d+$/.test(originalName)) {
    return `Device ${deviceIndex + 1}`
  }
  
  // For named pins, use the name but add index if there will be conflicts
  const baseName = originalName.replace(/_PIN$|_pin$/i, '').replace(/^PIN_|^pin_/i, '')
  
  // Common device type mapping
  if (/LED/i.test(baseName)) return `LED Device`
  if (/RELAY/i.test(baseName)) return `Relay Device` 
  if (/MOTOR/i.test(baseName)) return `Motor Device`
  if (/SENSOR/i.test(baseName)) return `Sensor Device`
  if (/CS|CHIP_SELECT/i.test(baseName)) return `SPI Device`
  
  return `${baseName} Device`
}