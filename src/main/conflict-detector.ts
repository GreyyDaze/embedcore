// Conflict detector - FIXED: Focus on register editing blocks, not device conflicts
import { Topology, ComponentNode } from '../shared/schemas'

export interface Conflict {
  type: 'pin_register_blocked' | 'bus_register_blocked' | 'i2c_address_conflict' | 'topology_issue'
  severity: 'error' | 'warning' | 'info'
  message: string
  components: string[] // Component IDs involved
  affectedPins?: string[] // For pin conflicts
  affectedAddresses?: string[] // For I2C conflicts
  blocksRegisterEditing: boolean // Whether this conflict blocks register editing
}

export function detectConflicts(topology: Topology): Conflict[] {
  const conflicts: Conflict[] = []
  const { components, connections } = topology

  // Check for pin register editing blocks
  detectPinRegisterBlocks(components, conflicts)
  
  // Check for bus register editing blocks  
  detectBusRegisterBlocks(components, conflicts)
  
  // Check for I2C address conflicts (informational)
  detectI2CAddressConflicts(components, conflicts)
  
  // Check topology structure issues
  detectTopologyIssues(components, connections, conflicts)

  return conflicts
}

function detectPinRegisterBlocks(components: ComponentNode[], conflicts: Conflict[]) {
  // Find pin nodes that have register editing blocked
  const pinNodes = components.filter(c => c.id.includes('_PIN_'))
  
  pinNodes.forEach(pin => {
    if (pin.metadata?.registerEditingBlocked) {
      const deviceCount = pin.metadata.deviceCount || 0
      const pinNumber = pin.pins?.[0] || pin.id.split('_').pop()
      
      conflicts.push({
        type: 'pin_register_blocked',
        severity: 'error',
        message: `Pin ${pinNumber} register editing blocked - ${deviceCount} devices using same pin`,
        components: [pin.id],
        affectedPins: [pinNumber || ''],
        blocksRegisterEditing: true
      })
    }
  })
}

function detectBusRegisterBlocks(components: ComponentNode[], conflicts: Conflict[]) {
  // Check I2C bus for register editing blocks due to address conflicts
  const i2cBus = components.find(c => c.id === 'I2C')
  if (i2cBus?.metadata?.registerEditingBlocked) {
    const conflictAddresses = i2cBus.metadata.addressConflicts || []
    
    conflicts.push({
      type: 'bus_register_blocked',
      severity: 'error',
      message: `I2C bus register editing blocked - address conflicts at: ${conflictAddresses.join(', ')}`,
      components: [i2cBus.id],
      affectedAddresses: conflictAddresses,
      blocksRegisterEditing: true
    })
  }
  
  // Check other buses for potential conflicts
  const spiBus = components.find(c => c.id === 'SPI')
  if (spiBus?.metadata?.registerEditingBlocked) {
    conflicts.push({
      type: 'bus_register_blocked',
      severity: 'error',
      message: `SPI bus register editing blocked due to configuration conflicts`,
      components: [spiBus.id],
      blocksRegisterEditing: true
    })
  }
}

function detectI2CAddressConflicts(components: ComponentNode[], conflicts: Conflict[]) {
  // Group I2C devices by address for informational conflicts
  const i2cDevices = components.filter(c => 
    c.type === 'OTHER' && 
    c.bus === 'I2C' && 
    c.address
  )
  
  const addressGroups = new Map<string, ComponentNode[]>()
  
  i2cDevices.forEach(device => {
    const address = device.address!
    if (!addressGroups.has(address)) {
      addressGroups.set(address, [])
    }
    addressGroups.get(address)!.push(device)
  })

  addressGroups.forEach((devices, address) => {
    if (devices.length > 1) {
      const deviceNames = devices.map(d => d.name.replace(' (ADDRESS CONFLICT)', ''))
      
      conflicts.push({
        type: 'i2c_address_conflict',
        severity: 'warning', // Informational - doesn't block device registers
        message: `${devices.length} I2C devices share address ${address}: ${deviceNames.join(', ')}`,
        components: devices.map(d => d.id),
        affectedAddresses: [address],
        blocksRegisterEditing: false // This is informational only
      })
    }
  })
}

function detectTopologyIssues(components: ComponentNode[], connections: ConnectionEdge[], conflicts: Conflict[]) {
  // Check for orphaned devices
  const connectedComponents = new Set(connections.flatMap(c => [c.source, c.target]))
  const orphanedDevices = components.filter(c => 
    c.type === 'OTHER' && !connectedComponents.has(c.id)
  )
  
  if (orphanedDevices.length > 0) {
    conflicts.push({
      type: 'topology_issue',
      severity: 'warning',
      message: `${orphanedDevices.length} orphaned devices found: ${orphanedDevices.map(d => d.name).join(', ')}`,
      components: orphanedDevices.map(d => d.id),
      blocksRegisterEditing: false
    })
  }

  // Check for missing hierarchical connections (devices bypassing pins)
  const spiDevices = components.filter(c => c.id.includes('SPI_DEV_'))
  
  spiDevices.forEach(device => {
    const directSPIConnection = connections.some(conn => 
      conn.source === device.id && conn.target === 'SPI'
    )
    
    const viaPinConnection = connections.some(conn => 
      conn.source === device.id && conn.target.includes('SPI_PIN_')
    )
    
    if (directSPIConnection && !viaPinConnection) {
      conflicts.push({
        type: 'topology_issue',
        severity: 'info',
        message: `SPI device ${device.name} bypasses pin hierarchy`,
        components: [device.id],
        blocksRegisterEditing: false
      })
    }
  })
}

export function getConflictSummary(conflicts: Conflict[]): { errors: number, warnings: number, infos: number } {
  return {
    errors: conflicts.filter(c => c.severity === 'error').length,
    warnings: conflicts.filter(c => c.severity === 'warning').length,
    infos: conflicts.filter(c => c.severity === 'info').length
  }
}

// FIXED: Check if register editing is blocked for a component
export function isRegisterEditingBlocked(componentId: string, conflicts: Conflict[], topology: Topology): { blocked: boolean, reason?: string } {
  const component = topology.components.find(c => c.id === componentId)
  
  if (!component) {
    return { blocked: false }
  }
  
  // Check if this component itself has blocked register editing
  if (component.metadata?.registerEditingBlocked) {
    const blockingConflicts = conflicts.filter(c => 
      c.blocksRegisterEditing && c.components.includes(componentId)
    )
    
    if (blockingConflicts.length > 0) {
      return {
        blocked: true,
        reason: blockingConflicts.map(c => c.message).join('; ')
      }
    }
    
    // Fallback to metadata reason
    if (component.type === 'I2C') {
      return {
        blocked: true,
        reason: `I2C address conflicts prevent bus register editing`
      }
    } else if (component.id.includes('_PIN_')) {
      const deviceCount = component.metadata.deviceCount || 0
      return {
        blocked: true,
        reason: `Pin shared by ${deviceCount} devices`
      }
    }
  }
  
  // For devices, check if their controlling pin/bus has blocked editing
  if (component.type === 'OTHER') {
    // Check if device is controlled by a pin
    if (component.metadata?.controlledByPin) {
      return isRegisterEditingBlocked(component.metadata.controlledByPin, conflicts, topology)
    }
    
    // For I2C devices, check the I2C bus
    if (component.bus === 'I2C') {
      const i2cBus = topology.components.find(c => c.id === 'I2C')
      if (i2cBus) {
        const busResult = isRegisterEditingBlocked('I2C', conflicts, topology)
        if (busResult.blocked) {
          // Bus is blocked, but device internal registers are still editable
          return { blocked: false } // Device internal registers are separate
        }
      }
    }
  }
  
  return { blocked: false }
}

export function getConflictsForComponent(componentId: string, conflicts: Conflict[]): Conflict[] {
  return conflicts.filter(c => c.components.includes(componentId))
}

// Helper to check if a pin has register editing blocked
export function isPinRegisterEditingBlocked(pinId: string, conflicts: Conflict[], topology: Topology): { blocked: boolean, reason?: string } {
  const pin = topology.components.find(c => c.id === pinId)
  
  if (!pin || !pin.id.includes('_PIN_')) {
    return { blocked: false }
  }
  
  // Check pin-specific conflicts
  const pinConflicts = conflicts.filter(c => 
    c.type === 'pin_register_blocked' && c.components.includes(pinId)
  )
  
  if (pinConflicts.length > 0) {
    return {
      blocked: true,
      reason: pinConflicts.map(c => c.message).join('; ')
    }
  }
  
  // Check pin metadata
  if (pin.metadata?.registerEditingBlocked) {
    const deviceCount = pin.metadata.deviceCount || 0
    return {
      blocked: true,
      reason: `Pin shared by ${deviceCount} devices`
    }
  }
  
  return { blocked: false }
}

// Helper to check if a bus has register editing blocked
export function isBusRegisterEditingBlocked(busId: string, conflicts: Conflict[], topology: Topology): { blocked: boolean, reason?: string } {
  const bus = topology.components.find(c => c.id === busId)
  
  if (!bus || !['I2C', 'SPI', 'UART'].includes(bus.type)) {
    return { blocked: false }
  }
  
  // Check bus-specific conflicts
  const busConflicts = conflicts.filter(c => 
    c.type === 'bus_register_blocked' && c.components.includes(busId)
  )
  
  if (busConflicts.length > 0) {
    return {
      blocked: true,
      reason: busConflicts.map(c => c.message).join('; ')
    }
  }
  
  // Check bus metadata
  if (bus.metadata?.registerEditingBlocked) {
    if (busId === 'I2C') {
      const conflictAddresses = bus.metadata.addressConflicts || []
      return {
        blocked: true,
        reason: `Address conflicts at: ${conflictAddresses.join(', ')}`
      }
    } else {
      return {
        blocked: true,
        reason: `Bus configuration conflicts detected`
      }
    }
  }
  
  return { blocked: false }
}

// Helper to get all devices connected to a pin
export function getDevicesOnPin(pinId: string, topology: Topology): ComponentNode[] {
  return topology.components.filter(c => 
    c.type === 'OTHER' && 
    c.metadata?.controlledByPin === pinId
  )
}

// Helper to get all devices on a bus with the same address
export function getDevicesWithSameAddress(address: string, topology: Topology): ComponentNode[] {
  return topology.components.filter(c => 
    c.type === 'OTHER' && 
    c.address === address
  )
}

// Helper to validate that registers are only on appropriate components
export function validateRegisterPlacement(topology: Topology): string[] {
  const issues: string[] = []
  
  topology.components.forEach(component => {
    const hasRegisters = component.metadata?.registers && component.metadata.registers.length > 0
    const hasInternalRegisters = component.metadata?.internalRegisters && component.metadata.internalRegisters.length > 0
    
    if (hasRegisters) {
      // MCU registers should only be on pins, buses, or MCU itself
      if (component.type === 'OTHER' && !component.id.includes('_PIN_')) {
        issues.push(`Component ${component.name} (${component.id}) has MCU registers but is a device - should only have internal registers`)
      }
    }
    
    if (component.type === 'OTHER' && !hasInternalRegisters && !hasRegisters) {
      // Devices should have at least internal registers
      issues.push(`Device ${component.name} (${component.id}) has no internal registers defined`)
    }
    
    // Pin nodes should have registers
    if (component.id.includes('_PIN_') && !hasRegisters) {
      issues.push(`Pin node ${component.name} (${component.id}) missing registers`)
    }
    
    // Bus nodes should have registers for peripheral control
    if (['I2C', 'SPI'].includes(component.type) && !hasRegisters) {
      issues.push(`Bus ${component.name} (${component.id}) missing peripheral registers`)
    }
  })
  
  return issues
}

// Helper to get register editing status summary for UI
export function getRegisterEditingSummary(topology: Topology, conflicts: Conflict[]): {
  totalRegisters: number
  editableRegisters: number
  blockedRegisters: number
  blockedComponents: string[]
} {
  let totalRegisters = 0
  let editableRegisters = 0
  let blockedRegisters = 0
  const blockedComponents: string[] = []
  
  topology.components.forEach(component => {
    const registers = component.metadata?.registers || []
    if (registers.length > 0) {
      totalRegisters += registers.length
      
      const { blocked } = isRegisterEditingBlocked(component.id, conflicts, topology)
      if (blocked) {
        blockedRegisters += registers.length
        blockedComponents.push(component.id)
      } else {
        editableRegisters += registers.length
      }
    }
  })
  
  return {
    totalRegisters,
    editableRegisters,
    blockedRegisters,
    blockedComponents
  }
}