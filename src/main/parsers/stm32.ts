// STM32 parser - FIXED: Proper UART bus handling with TX/RX pins
import fs from 'fs'
import path from 'path'
import { Topology, createEmptyTopology, ComponentNode, ConnectionEdge } from '../../shared/schemas'
import ini from 'ini'

interface PinUsage {
  pin: string
  port: string
  devices: Array<{
    name: string
    type: 'GPIO' | 'SPI_CS' | 'I2C' | 'UART_TX' | 'UART_RX'
    busId?: string
    signal?: string
    label?: string
    lineNumber?: number
  }>
}

interface BusUsage {
  id: string
  type: 'I2C' | 'SPI' | 'UART'
  pins: string[]
  txPin?: string
  rxPin?: string
  csDevices?: Array<{
    csPin: string
    deviceName: string
    busId: string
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

export function parseStm32Project(rootDir: string): Topology {
  const topology = createEmptyTopology()
  const { components, connections } = topology

  // Find .ioc file
  const files = fs.readdirSync(rootDir)
  const iocFile = files.find((f) => f.toLowerCase().endsWith('.ioc'))
  if (!iocFile) return topology

  const iocPath = path.join(rootDir, iocFile)
  const content = fs.readFileSync(iocPath, 'utf8')

  // Data structures
  const pinUsages: Record<string, PinUsage> = {}
  const busUsages: Record<string, BusUsage> = {}
  const pinStates: Record<string, number> = {}

  // Parse .ioc file with enhanced logic
  parseIOCFile(content, pinUsages, busUsages)
  
  // Parse source files for HAL calls and pin states
  parseSourceFiles(rootDir, pinUsages, pinStates)

  // Create MCU
  components.push({ 
    id: 'MCU', 
    name: extractMCUName(content) || 'STM32', 
    type: 'MCU', 
    pins: [], 
    metadata: {} 
  })

  // Create bus nodes with registers
  createBusNodes(busUsages, components, connections, pinUsages)
  
  // Create pin hierarchy with conflict detection
  createPinHierarchy(pinUsages, components, connections, pinStates, busUsages)
  
  // Create device connections to pins/buses
  createDeviceHierarchy(busUsages, pinUsages, components, connections)

  return { components, connections }
}

function parseIOCFile(content: string, pinUsages: Record<string, PinUsage>, busUsages: Record<string, BusUsage>) {
  const lines = content.split('\n')
  
  lines.forEach((line, idx) => {
    // Parse pin configurations: PC2.GPIO_Label=LED1
    const pinMatch = line.match(/^P([A-Z])(\d+)\.(.+?)=(.+)$/)
    if (pinMatch) {
      const [, port, pinNum, property, value] = pinMatch
      const pin = `${port}${pinNum}`
      const fullPin = `${port}${pinNum}`
      
      if (!pinUsages[fullPin]) {
        pinUsages[fullPin] = { pin: fullPin, port, devices: [] }
      }
      
      if (property === 'Signal') {
        // Parse signal assignments like GPIO_Output, I2C1_SCL, SPI1_CS1, UART1_TX
        parseSignalAssignment(fullPin, value, pinUsages, busUsages)
      } else if (property.includes('_Label')) {
        // Parse labels like GPIO_Label=LED1, SPI_Label=SPI1_CS1
        parseLabelAssignment(fullPin, property, value, pinUsages, busUsages, idx + 1)
      }
    }
  })
}

function parseSignalAssignment(pin: string, signal: string, pinUsages: Record<string, PinUsage>, busUsages: Record<string, BusUsage>) {
  const pinUsage = pinUsages[pin]
  
  if (signal === 'GPIO_Output') {
    pinUsage.devices.push({
      name: `GPIO Device`,
      type: 'GPIO',
      signal
    })
  } else {
    // Parse bus signals like I2C1_SCL, SPI1_MOSI, UART1_TX, USART1_TX
    const busMatch = signal.match(/^(I2C\d+|SPI\d+|UART\d+|USART\d+)_(.+)$/)
    if (busMatch) {
      const [, busId, pinFunction] = busMatch
      let busType: 'I2C' | 'SPI' | 'UART' = 'I2C'
      
      if (busId.startsWith('I2C')) {
        busType = 'I2C'
      } else if (busId.startsWith('SPI')) {
        busType = 'SPI'
      } else if (busId.startsWith('UART') || busId.startsWith('USART')) {
        busType = 'UART'
      }
      
      // Ensure bus exists
      if (!busUsages[busId]) {
        busUsages[busId] = { id: busId, type: busType, pins: [] }
      }
      
      // Add pin to bus
      if (!busUsages[busId].pins.includes(pin)) {
        busUsages[busId].pins.push(pin)
      }
      
      // Handle UART TX/RX pins specifically
      if (busType === 'UART') {
        if (pinFunction.includes('TX')) {
          busUsages[busId].txPin = pin
        } else if (pinFunction.includes('RX')) {
          busUsages[busId].rxPin = pin
        }
      }
      
      // Determine device type based on pin function
      let deviceType: 'GPIO' | 'SPI_CS' | 'I2C' | 'UART_TX' | 'UART_RX' = 'GPIO'
      if (pinFunction.includes('CS')) {
        deviceType = 'SPI_CS'
      } else if (busType === 'I2C') {
        deviceType = 'I2C'
      } else if (pinFunction.includes('TX')) {
        deviceType = 'UART_TX'
      } else if (pinFunction.includes('RX')) {
        deviceType = 'UART_RX'
      }
      
      pinUsage.devices.push({
        name: `${busId} ${pinFunction}`,
        type: deviceType,
        busId,
        signal
      })
    }
  }
}

function parseLabelAssignment(pin: string, property: string, label: string, pinUsages: Record<string, PinUsage>, busUsages: Record<string, BusUsage>, lineNumber: number) {
  const pinUsage = pinUsages[pin]
  
  if (property === 'GPIO_Label') {
    // GPIO device with custom label
    pinUsage.devices.push({
      name: `${label} Device`,
      type: 'GPIO',
      label,
      lineNumber
    })
  } else if (property === 'SPI_Label') {
    // SPI device with label like SPI1_CS1, SPI1_CS2
    const spiMatch = label.match(/^(SPI\d+)_(.+)$/)
    if (spiMatch) {
      const [, busId, deviceFunction] = spiMatch
      
      if (!busUsages[busId]) {
        busUsages[busId] = { id: busId, type: 'SPI', pins: [] }
      }
      
      if (deviceFunction.startsWith('CS')) {
        // This is a CS device
        if (!busUsages[busId].csDevices) {
          busUsages[busId].csDevices = []
        }
        busUsages[busId].csDevices.push({
          csPin: pin,
          deviceName: `${label} Device`,
          busId
        })
        
        pinUsage.devices.push({
          name: `${label} Device`,
          type: 'SPI_CS',
          busId,
          label,
          lineNumber
        })
      }
    }
  } else if (property === 'I2C_Label') {
    const i2cMatch = label.match(/^(I2C\d+)_(.+)$/)
    if (i2cMatch) {
      const [, busId] = i2cMatch
      
      if (!busUsages[busId]) {
        busUsages[busId] = { id: busId, type: 'I2C', pins: [] }
      }
      
      pinUsage.devices.push({
        name: `${label}`,
        type: 'I2C',
        busId,
        label,
        lineNumber
      })
    }
  } else if (property === 'UART_Label') {
    const uartMatch = label.match(/^(UART\d+|USART\d+)_(.+)$/)
    if (uartMatch) {
      const [, busId, pinFunction] = uartMatch
      
      if (!busUsages[busId]) {
        busUsages[busId] = { id: busId, type: 'UART', pins: [] }
      }
      
      const deviceType = pinFunction.includes('TX') ? 'UART_TX' : 'UART_RX'
      
      pinUsage.devices.push({
        name: `${label}`,
        type: deviceType,
        busId,
        label,
        lineNumber
      })
    }
  }
}

function parseSourceFiles(rootDir: string, pinUsages: Record<string, PinUsage>, pinStates: Record<string, number>) {
  try {
    const sources = scanFiles(rootDir, ['.c', '.h'])
    for (const fp of sources) {
      const src = fs.readFileSync(fp, 'utf8')
      
      // Parse HAL_GPIO_WritePin calls
      const writeMatches = src.match(/HAL_GPIO_WritePin\s*\(\s*GPIO([A-Z])\s*,\s*GPIO_PIN_(\d+)\s*,\s*GPIO_PIN_(SET|RESET)\s*\)/g) || []
      
      writeMatches.forEach(match => {
        const writeMatch = match.match(/HAL_GPIO_WritePin\s*\(\s*GPIO([A-Z])\s*,\s*GPIO_PIN_(\d+)\s*,\s*GPIO_PIN_(SET|RESET)\s*\)/)
        if (writeMatch) {
          const [, port, pinNum, state] = writeMatch
          const pin = `${port}${pinNum}`
          pinStates[pin] = state === 'SET' ? 1 : 0
          
          // If pin not in .ioc, create GPIO device
          if (!pinUsages[pin]) {
            pinUsages[pin] = { pin, port, devices: [] }
            pinUsages[pin].devices.push({
              name: 'GPIO Device',
              type: 'GPIO'
            })
          }
        }
      })
    }
  } catch (error) {
    // Continue if source parsing fails
  }
}

function extractMCUName(content: string): string | null {
  const mcuMatch = content.match(/Mcu\.Name=(.+)/)
  return mcuMatch ? mcuMatch[1] : null
}

function createBusNodes(busUsages: Record<string, BusUsage>, components: ComponentNode[], connections: ConnectionEdge[], pinUsages: Record<string, PinUsage>) {
  Object.values(busUsages).forEach(bus => {
    const { id, type, pins, txPin, rxPin } = bus
    
    // Create bus registers based on type
    const registers = []
    if (type === 'I2C') {
      registers.push(
        { name: `${id}_CR1`, address: `${id}_BASE`, bits: 32, value: 0 },
        { name: `${id}_CR2`, address: `${id}_BASE+4`, bits: 32, value: 0 },
        { name: `${id}_DR`, address: `${id}_BASE+8`, bits: 8, value: 0 }
      )
    } else if (type === 'SPI') {
      registers.push(
        { name: `${id}_CR1`, address: `${id}_BASE`, bits: 16, value: 0 },
        { name: `${id}_CR2`, address: `${id}_BASE+2`, bits: 16, value: 0 },
        { name: `${id}_DR`, address: `${id}_BASE+C`, bits: 16, value: 0 }
      )
    } else if (type === 'UART') {
      registers.push(
        { name: `${id}_CR1`, address: `${id}_BASE`, bits: 32, value: 0 },
        { name: `${id}_BRR`, address: `${id}_BASE+8`, bits: 32, value: 0 },
        { name: `${id}_DR`, address: `${id}_BASE+4`, bits: 16, value: 0 }
      )
    }
    
    // Check for conflicts that would block bus register editing
    let registerEditingBlocked = false
    let conflictReason = ''
    
    if (type === 'UART') {
      // Check if UART TX/RX pins have conflicts (multiple devices on same pin)
      const txConflicts = txPin && pinUsages[txPin] ? pinUsages[txPin].devices.length > 1 : false
      const rxConflicts = rxPin && pinUsages[rxPin] ? pinUsages[rxPin].devices.length > 1 : false
      
      if (txConflicts || rxConflicts) {
        registerEditingBlocked = true
        const conflictPins = []
        if (txConflicts) conflictPins.push(`TX(${txPin})`)
        if (rxConflicts) conflictPins.push(`RX(${rxPin})`)
        conflictReason = `UART pin conflicts: ${conflictPins.join(', ')}`
      }
    }
    
    components.push({
      id,
      name: `${id} Bus`,
      type,
      pins,
      metadata: { 
        registers,
        registerEditingBlocked,
        conflictReason: conflictReason || undefined,
        txPin,
        rxPin
      }
    })
    
    connections.push({ 
      source: id, 
      target: 'MCU', 
      label: `${type} Bus`, 
      metadata: {} 
    })
  })
  
  // Create GPIO controller if needed
  const hasGPIOPins = Object.values(pinUsages).some(usage => 
    usage.devices.some(d => d.type === 'GPIO')
  )
  
  if (hasGPIOPins) {
    components.push({
      id: 'GPIO',
      name: 'GPIO Controller',
      type: 'GPIO',
      pins: [],
      metadata: {}
    })
    
    connections.push({ 
      source: 'GPIO', 
      target: 'MCU', 
      label: 'GPIO', 
      metadata: {} 
    })
  }
}

function createPinHierarchy(pinUsages: Record<string, PinUsage>, components: ComponentNode[], connections: ConnectionEdge[], pinStates: Record<string, number>, busUsages: Record<string, BusUsage>) {
  Object.values(pinUsages).forEach(usage => {
    const { pin, port, devices } = usage
    const hasMultipleDevices = devices.length > 1
    
    // Group devices by type to create appropriate pin nodes
    const gpioDevices = devices.filter(d => d.type === 'GPIO')
    const spiCSDevices = devices.filter(d => d.type === 'SPI_CS')
    const uartTXDevices = devices.filter(d => d.type === 'UART_TX')
    const uartRXDevices = devices.filter(d => d.type === 'UART_RX')
    
    // Create pin nodes based on primary usage
    if (spiCSDevices.length > 0) {
      createSPICSPinNode(pin, spiCSDevices, components, connections, pinStates, hasMultipleDevices)
    } else if (uartTXDevices.length > 0) {
      createUARTTXPinNode(pin, uartTXDevices, components, connections, pinStates, hasMultipleDevices, busUsages)
    } else if (uartRXDevices.length > 0) {
      createUARTRXPinNode(pin, uartRXDevices, components, connections, pinStates, hasMultipleDevices, busUsages)
    } else if (gpioDevices.length > 0) {
      createGPIOPinNode(pin, gpioDevices, components, connections, pinStates, hasMultipleDevices)
    }
  })
}

function createGPIOPinNode(pin: string, devices: any[], components: ComponentNode[], connections: ConnectionEdge[], pinStates: Record<string, number>, hasConflict: boolean) {
  const pinId = `GPIO_PIN_${pin}`
  
  const pinRegisters = [
    { name: `GPIO${pin}_ODR`, address: `GPIO${pin[0]}_BASE+14`, bits: 1, value: pinStates[pin] || 0 },
    { name: `GPIO${pin}_MODER`, address: `GPIO${pin[0]}_BASE`, bits: 2, value: 1 } // Output mode
  ]
  
  const pinMeta: any = {
    registers: pinRegisters,
    deviceCount: devices.length,
    registerEditingBlocked: hasConflict,
    pinType: 'GPIO'
  }
  
  const pinName = hasConflict ? `GPIO PIN${pin} ❌ BLOCKED (${devices.length} devices)` : `GPIO PIN${pin} ✅ EDITABLE`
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
    metadata: { hasConflict }
  })
}

function createSPICSPinNode(pin: string, devices: any[], components: ComponentNode[], connections: ConnectionEdge[], pinStates: Record<string, number>, hasConflict: boolean) {
  const pinId = `SPI_PIN_${pin}`
  
  const pinRegisters = [
    { name: `SPI_CS${pin}`, address: `GPIO${pin[0]}_BASE+14`, bits: 1, value: pinStates[pin] || 1 }, // CS starts HIGH
    { name: `GPIO${pin}_MODER`, address: `GPIO${pin[0]}_BASE`, bits: 2, value: 1 }
  ]
  
  const pinMeta: any = {
    registers: pinRegisters,
    deviceCount: devices.length,
    registerEditingBlocked: hasConflict,
    pinType: 'SPI_CS'
  }
  
  const pinName = hasConflict ? `SPI_PIN_${pin} ❌ BLOCKED (${devices.length} devices)` : `SPI_PIN_${pin} ✅ EDITABLE`
  components.push({
    id: pinId,
    name: pinName,
    type: 'SPI',
    pins: [pin],
    metadata: pinMeta
  })
  
  // Connect to appropriate SPI bus
  const busId = devices[0].busId || 'SPI1'
  connections.push({
    source: pinId,
    target: busId,
    label: `CS${pin}`,
    metadata: { hasConflict }
  })
}

function createUARTTXPinNode(pin: string, devices: any[], components: ComponentNode[], connections: ConnectionEdge[], pinStates: Record<string, number>, hasConflict: boolean, busUsages: Record<string, BusUsage>) {
  const pinId = `UART_TX_PIN_${pin}`
  
  const pinRegisters = [
    { name: `UART_TX${pin}`, address: `GPIO${pin[0]}_BASE+14`, bits: 1, value: pinStates[pin] || 1 },
    { name: `GPIO${pin}_MODER`, address: `GPIO${pin[0]}_BASE`, bits: 2, value: 2 } // Alternate function
  ]
  
  const pinMeta: any = {
    registers: pinRegisters,
    deviceCount: devices.length,
    registerEditingBlocked: hasConflict,
    pinType: 'UART_TX'
  }
  
  const pinName = hasConflict ? `TX_PIN_${pin} ❌ BLOCKED (${devices.length} devices)` : `TX_PIN_${pin} ✅ EDITABLE`
  components.push({
    id: pinId,
    name: pinName,
    type: 'UART',
    pins: [pin],
    metadata: pinMeta
  })
  
  // Connect to appropriate UART bus
  const busId = devices[0].busId || 'UART1'
  connections.push({
    source: pinId,
    target: busId,
    label: `TX${pin}`,
    metadata: { hasConflict }
  })
}

function createUARTRXPinNode(pin: string, devices: any[], components: ComponentNode[], connections: ConnectionEdge[], pinStates: Record<string, number>, hasConflict: boolean, busUsages: Record<string, BusUsage>) {
  const pinId = `UART_RX_PIN_${pin}`
  
  const pinRegisters = [
    { name: `UART_RX${pin}`, address: `GPIO${pin[0]}_BASE+14`, bits: 1, value: pinStates[pin] || 1 },
    { name: `GPIO${pin}_MODER`, address: `GPIO${pin[0]}_BASE`, bits: 2, value: 2 } // Alternate function
  ]
  
  const pinMeta: any = {
    registers: pinRegisters,
    deviceCount: devices.length,
    registerEditingBlocked: hasConflict,
    pinType: 'UART_RX'
  }
  
  const pinName = hasConflict ? `RX_PIN_${pin} ❌ BLOCKED (${devices.length} devices)` : `RX_PIN_${pin} ✅ EDITABLE`
  components.push({
    id: pinId,
    name: pinName,
    type: 'UART',
    pins: [pin],
    metadata: pinMeta
  })
  
  // Connect to appropriate UART bus
  const busId = devices[0].busId || 'UART1'
  connections.push({
    source: pinId,
    target: busId,
    label: `RX${pin}`,
    metadata: { hasConflict }
  })
}

function createDeviceHierarchy(busUsages: Record<string, BusUsage>, pinUsages: Record<string, PinUsage>, components: ComponentNode[], connections: ConnectionEdge[]) {
  // Create devices that connect to the pin nodes (not directly to buses)
  Object.values(pinUsages).forEach(usage => {
    const { pin, devices } = usage
    const hasConflict = devices.length > 1
    
    devices.forEach((device, idx) => {
      const deviceId = `DEV_${pin}_${idx}`
      let targetPinId: string
      let deviceName = device.name
      
      // Determine the target pin node based on device type
      if (device.type === 'SPI_CS') {
        targetPinId = `SPI_PIN_${pin}`
        deviceName = hasConflict ? `${device.name} (CS CONFLICT)` : device.name
      } else if (device.type === 'UART_TX') {
        targetPinId = `UART_TX_PIN_${pin}`
        deviceName = hasConflict ? `${device.name} (TX CONFLICT)` : device.name
      } else if (device.type === 'UART_RX') {
        targetPinId = `UART_RX_PIN_${pin}`
        deviceName = hasConflict ? `${device.name} (RX CONFLICT)` : device.name
      } else { // GPIO
        targetPinId = `GPIO_PIN_${pin}`
        deviceName = hasConflict ? `${device.name} (PIN CONFLICT)` : device.name
      }
      
      // Skip if target pin doesn't exist (shouldn't happen with proper hierarchy)
      const targetExists = components.some(c => c.id === targetPinId)
      if (!targetExists) return
      
      const deviceMeta: any = {
        originalLabel: device.label,
        lineNumber: device.lineNumber,
        controlledByPin: targetPinId,
        hasConflict,
        deviceType: device.type,
        busId: device.busId,
        internalRegisters: generateSTM32DeviceRegisters(device.name, device.type)
      }
      
      components.push({
        id: deviceId,
        name: deviceName,
        type: 'OTHER',
        pins: [pin],
        bus: device.busId || (device.type === 'GPIO' ? 'GPIO' : undefined),
        metadata: deviceMeta
      })
      
      connections.push({
        source: deviceId,
        target: targetPinId,
        label: 'device',
        metadata: { hasConflict }
      })
    })
  })
}

function generateSTM32DeviceRegisters(deviceName: string, deviceType: string) {
  if (deviceName.includes('LED')) {
    return [
      { name: 'LED_BRIGHTNESS', address: 'DEV_00', bits: 8, value: 255 },
      { name: 'LED_BLINK_PERIOD', address: 'DEV_01', bits: 16, value: 1000 }
    ]
  } else if (deviceName.includes('CS')) {
    return [
      { name: 'SPI_CONFIG', address: 'DEV_00', bits: 8, value: 0x00 },
      { name: 'SPI_STATUS', address: 'DEV_01', bits: 8, value: 0x00 },
      { name: 'SPI_DATA_BUF', address: 'DEV_02', bits: 16, value: 0x0000 }
    ]
  } else if (deviceType === 'UART_TX' || deviceType === 'UART_RX') {
    return [
      { name: 'UART_BAUD_CONFIG', address: 'DEV_00', bits: 32, value: 115200 },
      { name: 'UART_PARITY', address: 'DEV_01', bits: 2, value: 0 }
    ]
  }
  
  return [
    { name: 'DEV_CTRL', address: 'DEV_00', bits: 8, value: 0x00 }
  ]
}