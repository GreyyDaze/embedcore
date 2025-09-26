import { z } from 'zod'

export const ComponentSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['I2C', 'SPI', 'GPIO', 'UART', 'ADC', 'PWM', 'BUS', 'MCU', 'OTHER']).default('OTHER'),
  pins: z.array(z.string()).default([]),
  address: z.string().optional(),
  bus: z.string().optional(),
  metadata: z.record(z.any()).default({})
})

export type ComponentNode = z.infer<typeof ComponentSchema>

export const ConnectionSchema = z.object({
  source: z.string(),
  target: z.string(),
  label: z.string().optional(),
  metadata: z.record(z.any()).default({})
})

export type ConnectionEdge = z.infer<typeof ConnectionSchema>

export const TopologySchema = z.object({
  components: z.array(ComponentSchema),
  connections: z.array(ConnectionSchema)
})

export type Topology = z.infer<typeof TopologySchema>

export function createEmptyTopology(): Topology {
  return { components: [], connections: [] }
}

export function mergeTopologies(base: Topology, extra: Topology): Topology {
  const idSeen = new Set(base.components.map((c) => c.id))
  const components = base.components.concat(
    extra.components.filter((c) => !idSeen.has(c.id))
  )
  const key = (e: ConnectionEdge) => `${e.source}->${e.target}:${e.label ?? ''}`
  const edgeSeen = new Set(base.connections.map(key))
  const connections = base.connections.concat(
    extra.connections.filter((e) => !edgeSeen.has(key(e)))
  )
  return { components, connections }
}

export const ConflictSchema = z.object({
  type: z.enum(['duplicate_i2c_address', 'duplicate_spi_cs', 'gpio_conflict', 'bus_conflict']),
  severity: z.enum(['error', 'warning', 'info']),
  message: z.string(),
  components: z.array(z.string())
})

export type Conflict = z.infer<typeof ConflictSchema>

export const ModuleNodeSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  type: z.enum(['file', 'module', 'library']).default('file'),
  functions: z.array(z.string()).default([]),
  pins: z.array(z.string()).default([]),
  devices: z.array(z.string()).default([]),
  metadata: z.record(z.any()).default({})
})

export type ModuleNode = z.infer<typeof ModuleNodeSchema>

export const ModuleEdgeSchema = z.object({
  source: z.string(),
  target: z.string(),
  type: z.enum(['include', 'call', 'dependency']).default('dependency'),
  label: z.string().optional(),
  metadata: z.record(z.any()).default({})
})

export type ModuleEdge = z.infer<typeof ModuleEdgeSchema>

export const ModuleGraphSchema = z.object({
  modules: z.array(ModuleNodeSchema),
  dependencies: z.array(ModuleEdgeSchema)
})

export type ModuleGraph = z.infer<typeof ModuleGraphSchema>

export function createEmptyModuleGraph(): ModuleGraph {
  return { modules: [], dependencies: [] }
}


