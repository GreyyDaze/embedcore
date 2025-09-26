import { Component, ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  Button,
  Group,
  ScrollArea,
  Stack,
  Text,
  Title,
  Divider,
  Badge,
  ActionIcon,
  Tooltip,
  Alert,
  TextInput
} from '@mantine/core'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import {
  IconZoomIn,
  IconZoomOut,
  IconMaximize,
  IconHandMove,
  IconPointer,
  IconCopy,
  IconAlertCircle,
  IconSearch,
  IconFile,
  IconCode
} from '@tabler/icons-react'
import ForceGraph2D from 'react-force-graph-2d'
class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message?: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props)
    this.state = { hasError: false }
  }
  static getDerivedStateFromError(error: unknown): { hasError: boolean; message?: string } {
    return { hasError: true, message: String(error) }
  }
  componentDidCatch(error: unknown): void {
    console.error('Renderer error:', error)
  }
  render(): ReactNode {
    if (this.state.hasError) {
      const errorText = `UI Error: ${this.state.message}\nTimestamp: ${new Date().toISOString()}`
      return (
        <div
          style={{ padding: 16, color: '#ef4444', fontFamily: 'ui-monospace, Menlo, monospace' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
            <span>UI error: {this.state.message}</span>
            <ActionIcon
              size="sm"
              variant="subtle"
              color="red"
              onClick={() => {
                navigator.clipboard.writeText(errorText).catch(() => {
                  // Fallback for older browsers
                  const textArea = document.createElement('textarea')
                  textArea.value = errorText
                  document.body.appendChild(textArea)
                  textArea.select()
                  document.execCommand('copy')
                  document.body.removeChild(textArea)
                })
              }}
            >
              <IconCopy size={14} />
            </ActionIcon>
          </div>
          <div style={{ fontSize: '12px', color: '#666' }}>
            Click the copy button to copy error details
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

type ComponentNode = {
  id: string
  name: string
  type: 'I2C' | 'SPI' | 'GPIO' | 'UART' | 'ADC' | 'PWM' | 'BUS' | 'MCU' | 'OTHER'
  pins?: string[]
  address?: string
  bus?: string
  metadata?: any
}
type ConnectionEdge = { source: string; target: string; label?: string }
type GraphNode = { id: string; name?: string; group: ComponentNode['type']; x?: number; y?: number }
type GraphLink = { source: string; target: string }
type TreeNode = { name: string; path: string; type: 'file' | 'dir'; children?: TreeNode[] }
type Conflict = {
  type:
    | 'duplicate_i2c_address'
    | 'duplicate_spi_cs'
    | 'gpio_conflict'
    | 'bus_conflict'
    | 'uart_pin_conflict'
  severity: 'error' | 'warning' | 'info'
  message: string
  components: string[]
  affectedPins?: string[]
  affectedAddresses?: string[]
  blocksRegisterEditing?: boolean
}

type ModuleGraph = {
  modules: Array<{
    id: string
    name: string
    path: string
    type: 'file' | 'module' | 'library'
    functions: string[]
    pins: string[]
    devices: string[]
    metadata: any
  }>
  dependencies: Array<{
    source: string
    target: string
    type: 'include' | 'call' | 'dependency'
    label?: string
    metadata: any
  }>
}

function App(): React.JSX.Element {
  const [topology, setTopology] = useState<{
    components: ComponentNode[]
    connections: ConnectionEdge[]
  }>({
    components: [],
    connections: []
  })
  const [conflicts, setConflicts] = useState<Conflict[]>([])
  const [selected, setSelected] = useState<ComponentNode | null>(null)
  const [moduleGraph, setModuleGraph] = useState<ModuleGraph | null>(null)
  const [moduleQuery, setModuleQuery] = useState<string>('')
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null)
  const [showModuleGraph, setShowModuleGraph] = useState(false)
  const [isLoadingModules, setIsLoadingModules] = useState(false)
  const [showRegisters, setShowRegisters] = useState(true)
  const [showModuleDetails, setShowModuleDetails] = useState(true)

  const copyToClipboard = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
    } catch (err) {
      // Fallback for older browsers
      const textArea = document.createElement('textarea')
      textArea.value = text
      document.body.appendChild(textArea)
      textArea.select()
      document.execCommand('copy')
      document.body.removeChild(textArea)
    }
  }

  // Helper functions for conflict-aware register editing
  const isRegisterEditingBlocked = (componentId: string): { blocked: boolean; reason?: string } => {
    const blockingConflicts = conflicts.filter(
      (c) => c.blocksRegisterEditing && c.components.includes(componentId)
    )

    if (blockingConflicts.length > 0) {
      return {
        blocked: true,
        reason: blockingConflicts.map((c) => c.message).join('; ')
      }
    }

    return { blocked: false }
  }

  const getConflictsForComponent = (componentId: string): Conflict[] => {
    return conflicts.filter((c) => c.components.includes(componentId))
  }

  const generateComponentsText = (): string => {
    const lines: string[] = []
    lines.push(`Components (${topology.components.length})`)
    topology.components.forEach((c) => {
      const regs = (c as any)?.metadata?.registers as
        | { name: string; address: string; bits: number; value?: number }[]
        | undefined
      const regText =
        regs && regs.length > 0
          ? ` | regs: ${regs.map((r) => `${r.name}=${(r.value ?? 0).toString(16)}`).join(', ')}`
          : ''
      lines.push(
        `- ${c.name} [${c.type}] id=${c.id}${c.address ? ` addr=${c.address}` : ''}${c.bus ? ` bus=${c.bus}` : ''}${c.pins?.length ? ` pins=${c.pins.join(',')}` : ''}${regText}`
      )
    })
    return lines.join('\n')
  }

  const generateGraphText = (): string => {
    const lines: string[] = []
    lines.push('Graph')
    lines.push(`Nodes: ${topology.components.length}`)
    lines.push(`Links: ${topology.connections.length}`)
    lines.push('')
    lines.push('Nodes:')
    topology.components.forEach((c) => {
      lines.push(`  ${c.id} (${c.type}) - ${c.name}`)
    })
    lines.push('')
    lines.push('Links:')
    topology.connections.forEach((e) => {
      lines.push(`  ${e.source} -> ${e.target}${e.label ? ` [${e.label}]` : ''}`)
    })
    return lines.join('\n')
  }

  const graphData = useMemo((): { nodes: (GraphNode & { on?: boolean })[]; links: GraphLink[] } => {
    const nodes = topology.components.map((c) => {
      const regs = (c as any)?.metadata?.registers as
        | { value?: number; bits?: number }[]
        | undefined
      const on =
        Array.isArray(regs) && regs.length > 0 ? ((regs[0].value ?? 0) & 1) === 1 : undefined
      return { id: c.id, name: c.name, group: c.type, on }
    })
    const links = topology.connections.map((e) => ({ source: e.source, target: e.target }))
    return { nodes, links }
  }, [topology])

  const baseColorByType = (type: ComponentNode['type']): string =>
    ({
      MCU: '#1e293b',
      I2C: '#0ea5e9',
      SPI: '#f59e0b',
      GPIO: '#10b981',
      UART: '#8b5cf6',
      ADC: '#ef4444',
      PWM: '#22c55e',
      OTHER: '#94a3b8',
      BUS: '#64748b'
    })[type] || '#94a3b8'

  const colorByNode = (node: GraphNode & { on?: boolean }): string => {
    if (node.group === 'GPIO' && typeof node.on === 'boolean') {
      return node.on ? '#10b981' : '#94a3b8'
    }
    return baseColorByType(node.group)
  }

  const onOpenProject = async (): Promise<void> => {
    if (
      window.api &&
      'parseProject' in window.api &&
      typeof window.api.parseProject === 'function'
    ) {
      // Clear existing data first
      setTopology({ components: [], connections: [] })
      setConflicts([])
      setModuleGraph(null)
      setSelectedModuleId(null)
      setSelected(null)
      
      const res = (await window.api.parseProject()) as {
        topology: { components: ComponentNode[]; connections: ConnectionEdge[] }
        conflicts: Conflict[]
      } | null
      if (res) {
        setTopology(res.topology)
        setConflicts(res.conflicts)
      }
      
      // refresh file tree and module graph after selecting a project
      await loadFileTree()
      await loadModuleGraph()
      shouldFitRef.current = true
      return
    }
    alert('Project parsing is only available in the Electron app context.')
  }

  useEffect(() => {
    // If there is a last project, load it on start and populate tree
    ;(async () => {
      const last = await window.api.getLastProjectRoot()
      if (last) {
        const res = (await window.api.parseProject(last)) as {
          topology: { components: ComponentNode[]; connections: ConnectionEdge[] }
          conflicts: Conflict[]
        } | null
        if (res) {
          setTopology(res.topology)
          setConflicts(res.conflicts)
        }
        await loadFileTree()
        await loadModuleGraph()
        shouldFitRef.current = true
      }
    })().catch(() => {})
  }, [])

  const centerRef = useRef<HTMLDivElement | null>(null)
  const graphRef = useRef<any>(null)
  const shouldFitRef = useRef<boolean>(false)
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  useEffect(() => {
    const measure = (): void => {
      if (!centerRef.current) return
      const rect = centerRef.current.getBoundingClientRect()
      setSize({ w: Math.max(100, rect.width), h: Math.max(100, rect.height) })
    }
    const ro = new ResizeObserver(() => measure())
    if (centerRef.current) ro.observe(centerRef.current)
    measure()
    if (window.api && 'onRequestOpenProject' in window.api) {
      window.api.onRequestOpenProject(() => {
        onOpenProject().catch(() => {})
      })
    }
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    // Fit graph when container size changes
    const hasNodes = topology.components.length > 0
    if (hasNodes && size.w > 0 && size.h > 0 && graphRef.current) {
      try {
        graphRef.current.zoomToFit(400, 20)
      } catch {}
    }
  }, [size])

  const [fileTree, setFileTree] = useState<TreeNode | null>(null)
  const [showFiles, setShowFiles] = useState(true)
  const [showComponents, setShowComponents] = useState(true)
  const [panMode, setPanMode] = useState(true)

  const loadFileTree = async (): Promise<void> => {
    const tree = await window.api.readFileTree()
    setFileTree(tree)
  }

  const loadModuleGraph = async (): Promise<void> => {
    if (!('getModuleGraph' in window.api)) {
      console.log('getModuleGraph not available in window.api')
      return
    }
    
    setIsLoadingModules(true)
    console.log('Loading module graph...')
    
    try {
      const mg = (await window.api.getModuleGraph()) as ModuleGraph | null
      console.log('Module graph loaded:', mg)
      setModuleGraph(mg)

      // Clear selected module when loading new project
      setSelectedModuleId(null)
      
      // Restore last selected module from localStorage only if it exists in the new project
      const lastModuleId = localStorage.getItem('lastSelectedModule')
      if (lastModuleId && mg?.modules.find((m) => m.id === lastModuleId)) {
        setSelectedModuleId(lastModuleId)
      } else {
        // Clear localStorage if the module doesn't exist in the new project
        localStorage.removeItem('lastSelectedModule')
      }
    } finally {
      setIsLoadingModules(false)
    }
  }

  useEffect(() => {
    loadFileTree().catch(() => {})
  }, [])

  const renderTree = (node: TreeNode | null, depth = 0): ReactNode => {
    if (!node) return null
    const isDir = node.type === 'dir'
  return (
      <div key={node.path} style={{ paddingLeft: depth * 10 }}>
        <Text size="sm" c={isDir ? 'dark' : 'dimmed'}>
          {node.name}
        </Text>
        {isDir && node.children && node.children.map((c) => renderTree(c, depth + 1))}
      </div>
    )
  }

  const setRegisterValue = (componentId: string, registerIndex: number, value: number): void => {
    // Update in topology
    const components = topology.components.map((c) => {
      if (c.id !== componentId) return c
      const next: any = { ...c, metadata: { ...(c as any).metadata } }
      const regs = Array.isArray(next.metadata?.registers) ? [...next.metadata.registers] : []
      if (regs[registerIndex]) regs[registerIndex] = { ...regs[registerIndex], value }
      next.metadata.registers = regs
      return next
    })
    setTopology({ ...topology, components })
    // Update selected copy if currently selected
    if (selected && selected.id === componentId) {
      const sel: any = { ...selected, metadata: { ...(selected as any).metadata } }
      const regs = Array.isArray(sel.metadata?.registers) ? [...sel.metadata.registers] : []
      if (regs[registerIndex]) regs[registerIndex] = { ...regs[registerIndex], value }
      sel.metadata.registers = regs
      setSelected(sel)
    }
    shouldFitRef.current = true
  }

  return (
    <ErrorBoundary>
      <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
        {/* Header */}
        <div
          style={{
            height: '56px',
            borderBottom: '1px solid #e5e7eb',
            display: 'flex',
            alignItems: 'center',
            padding: '0 16px',
            backgroundColor: '#ffffff'
          }}
        >
          <Group justify="space-between" style={{ width: '100%' }}>
            <Group gap="sm">
              <Title order={5}>EmbedCore</Title>
              <Badge color="gray" variant="light">
                MVP
              </Badge>
            </Group>
            <Group gap="xs">
              <Tooltip label="Zoom out">
                <ActionIcon
                  variant="subtle"
                  onClick={() => graphRef.current?.zoom((graphRef.current?.zoom() || 1) * 0.8, 200)}
                >
                  <IconZoomOut size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Fit">
                <ActionIcon variant="subtle" onClick={() => graphRef.current?.zoomToFit(400, 20)}>
                  <IconMaximize size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Zoom in">
                <ActionIcon
                  variant="subtle"
                  onClick={() =>
                    graphRef.current?.zoom((graphRef.current?.zoom() || 1) * 1.25, 200)
                  }
                >
                  <IconZoomIn size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Copy graph">
                <ActionIcon variant="subtle" onClick={() => copyToClipboard(generateGraphText())}>
                  <IconCopy size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label={panMode ? 'Pan mode' : 'Select mode'}>
                <ActionIcon variant="default" onClick={() => setPanMode((v) => !v)}>
                  {panMode ? <IconHandMove size={18} /> : <IconPointer size={18} />}
                </ActionIcon>
              </Tooltip>
              <Button variant="light" onClick={onOpenProject}>
                Open Project…
              </Button>
            </Group>
          </Group>
        </div>

        {/* Main Content with Resizable Panels */}
        <div style={{ flex: 1, display: 'flex' }}>
          <PanelGroup direction="horizontal" style={{ width: '100%', height: '100%' }}>
            {/* Left Sidebar */}
            <Panel defaultSize={25} minSize={20} maxSize={40}>
              <div style={{ padding: '16px', height: '100%', backgroundColor: '#ffffff' }}>
                <ScrollArea h="100%">
                  <Stack gap="sm">
                    <Button onClick={onOpenProject} variant="default" fullWidth>
                      Open Project…
                    </Button>
                    <Divider
                      label={
                        <Group justify="space-between" wrap="nowrap">
                          <Text size="xs" c="dimmed">
                            Project Files
                          </Text>
                          <Button
                            size="xs"
                            variant="subtle"
                            onClick={() => setShowFiles((v) => !v)}
                          >
                            {showFiles ? 'Collapse' : 'Expand'}
                          </Button>
                        </Group>
                      }
                      labelPosition="left"
                      my="xs"
                    />
                    {showFiles ? (
                      <ScrollArea h="25vh" style={{ minHeight: '100px' }}>
                        {renderTree(fileTree)}
                      </ScrollArea>
                    ) : null}
                    <Divider
                      label={
                        <Group justify="space-between" wrap="nowrap">
                          <Text size="xs" c="dimmed">
                            Components
                          </Text>
                          <Group gap="xs">
                            <Button
                              size="xs"
                              variant="subtle"
                              onClick={() => setShowComponents((v) => !v)}
                            >
                              {showComponents ? 'Collapse' : 'Expand'}
                            </Button>
                            <Tooltip label="Copy components list">
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                onClick={() => copyToClipboard(generateComponentsText())}
                              >
                                <IconCopy size={14} />
                              </ActionIcon>
                            </Tooltip>
                          </Group>
                        </Group>
                      }
                      labelPosition="left"
                      my="xs"
                    />
                    {showComponents ? (
                      <ScrollArea h="25vh" style={{ minHeight: '100px' }}>
                        <Stack gap="xs">
                          {topology.components.map((c) => (
                            <Button
                              key={c.id}
                              variant="subtle"
                              onClick={() => setSelected(c)}
                              justify="flex-start"
                            >
                              <div>
                                <div style={{ fontWeight: 600 }}>{c.name}</div>
                                <Text size="xs" c="dimmed">
                                  {c.type}
                                </Text>
                              </div>
                            </Button>
                          ))}
                        </Stack>
                      </ScrollArea>
                    ) : null}
                    <Divider
                      label={
                        <Group justify="space-between" wrap="nowrap">
                          <Text size="xs" c="dimmed">
                            Modules
                          </Text>
                          <Group gap="xs">
                            <Tooltip
                              label={
                                showModuleGraph ? 'Hide dependency graph' : 'Show dependency graph'
                              }
                            >
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                onClick={() => setShowModuleGraph(!showModuleGraph)}
                                disabled={isLoadingModules || !moduleGraph || moduleGraph.modules.length === 0}
                              >
                                <IconCode size={14} />
                              </ActionIcon>
                            </Tooltip>
                            <Tooltip label="Copy module list">
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                onClick={() => {
                                  if (!moduleGraph) return
                                  const lines: string[] = []
                                  lines.push(`Modules (${moduleGraph.modules.length})`)
                                  moduleGraph.modules.forEach((m) => {
                                    lines.push(`- ${m.name} (${m.type}) :: ${m.path}`)
                                  })
                                  lines.push('')
                                  lines.push('Dependencies:')
                                  moduleGraph.dependencies.forEach((d) => {
                                    lines.push(
                                      `  ${d.source} -> ${d.target} [${d.type}${d.label ? `:${d.label}` : ''}]`
                                    )
                                  })
                                  copyToClipboard(lines.join('\n'))
                                }}
                                disabled={isLoadingModules || !moduleGraph || moduleGraph.modules.length === 0}
                              >
                                <IconCopy size={14} />
                              </ActionIcon>
                            </Tooltip>
                          </Group>
                        </Group>
                      }
                      labelPosition="left"
                      my="xs"
                    />
                    <Group gap="xs">
                      <TextInput
                        placeholder="Search modules"
                        leftSection={<IconSearch size={14} />}
                        value={moduleQuery}
                        onChange={(e) => setModuleQuery(e.currentTarget.value)}
                        disabled={isLoadingModules || !moduleGraph || moduleGraph.modules.length === 0}
                      />
                    </Group>
                    <ScrollArea h="25vh" style={{ minHeight: '100px' }}>
                      <Stack gap="xs">
                         {(() => {
                           console.log('Rendering modules section, moduleGraph:', moduleGraph)
                           console.log('Module count:', moduleGraph?.modules?.length)

                           if (isLoadingModules) {
                             return (
                               <Text size="xs" c="dimmed">
                                 Loading modules...
                               </Text>
                             )
                           }

                           if (!moduleGraph) {
                             return (
                               <Text size="xs" c="dimmed">
                                 No project loaded
                               </Text>
                             )
                           }

                           if (!moduleGraph.modules || moduleGraph.modules.length === 0) {
                             return (
                               <Text size="xs" c="dimmed">
                                 No modules found
                               </Text>
                             )
                           }

                          return moduleGraph.modules
                            .filter((m) =>
                              moduleQuery
                                ? `${m.name} ${m.path}`
                                    .toLowerCase()
                                    .includes(moduleQuery.toLowerCase())
                                : true
                            )
                            .map((m) => (
                              <Group
                                key={m.id}
                                gap="xs"
                                wrap="nowrap"
                                style={{ cursor: 'pointer' }}
                                onClick={() => {
                                  setSelectedModuleId(m.id)
                                  localStorage.setItem('lastSelectedModule', m.id)
                                }}
                              >
                                <IconFile size={14} />
                                <div style={{ overflow: 'hidden' }}>
                                  <Text
                                    size="sm"
                                    fw={600}
                                    style={{
                                      whiteSpace: 'nowrap',
                                      textOverflow: 'ellipsis',
                                      overflow: 'hidden'
                                    }}
                                  >
                                    {m.name}
                                  </Text>
                                  <Text
                                    size="xs"
                                    c="dimmed"
                                    style={{
                                      whiteSpace: 'nowrap',
                                      textOverflow: 'ellipsis',
                                      overflow: 'hidden'
                                    }}
                                  >
                                    {m.path}
                                  </Text>
                                </div>
                                <Tooltip label="Copy details">
                                  <ActionIcon
                                    size="sm"
                                    variant="subtle"
                                    onClick={() => {
                                      const lines: string[] = []
                                      lines.push(`${m.name} :: ${m.path}`)
                                      if (m.functions?.length)
                                        lines.push(`functions: ${m.functions.join(', ')}`)
                                      if (m.pins?.length) lines.push(`pins: ${m.pins.join(', ')}`)
                                      if (m.devices?.length)
                                        lines.push(`devices: ${m.devices.join(', ')}`)
                                      copyToClipboard(lines.join('\n'))
                                    }}
                                  >
                                    <IconCode size={14} />
                                  </ActionIcon>
                                </Tooltip>
                              </Group>
                            ))
                        })()}
                      </Stack>
                    </ScrollArea>
                    {showModuleGraph && moduleGraph && (
                      <>
                        <Divider
                          label={
                            <Text size="xs" c="dimmed">
                              Dependency Graph
                            </Text>
                          }
                          labelPosition="left"
                          my="xs"
                        />
                        <ScrollArea
                          h="15vh"
                          style={{
                            minHeight: '80px',
                            border: '1px solid #e5e7eb',
                            borderRadius: '4px'
                          }}
                        >
                          <div
                            style={{
                              padding: '8px',
                              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                              fontSize: '12px'
                            }}
                          >
                            {moduleGraph.dependencies.length === 0 ? (
                              <Text size="xs" c="dimmed">
                                No dependencies found
                              </Text>
                            ) : (
                              moduleGraph.dependencies.map((dep, idx) => (
                                <div key={idx} style={{ marginBottom: '4px' }}>
                                  <Text size="xs">
                                    {dep.source} → {dep.target}
                                    {dep.type !== 'dependency' && ` (${dep.type})`}
                                    {dep.label && ` [${dep.label}]`}
                                  </Text>
                                </div>
                              ))
                            )}
                          </div>
                        </ScrollArea>
                      </>
                    )}
                  </Stack>
                </ScrollArea>
              </div>
            </Panel>

            {/* Resize Handle */}
            <PanelResizeHandle
              style={{ width: '4px', backgroundColor: '#e5e7eb', cursor: 'col-resize' }}
            />

            {/* Main Content Area */}
            <Panel defaultSize={50} minSize={30}>
              <div
                ref={centerRef}
                style={{ height: '100%', background: '#ffffff', position: 'relative' }}
              >
                {size.w > 0 && size.h > 0 ? (
                  <ForceGraph2D
                    ref={graphRef}
                    graphData={graphData as unknown as { nodes: GraphNode[]; links: GraphLink[] }}
                    width={size.w}
                    height={size.h}
                    backgroundColor="#ffffff"
                    enableZoomInteraction={panMode}
                    enableNodeDrag={panMode}
                    cooldownTicks={60}
                    onEngineStop={() => {
                      if (shouldFitRef.current && graphRef.current) {
                        try {
                          graphRef.current.zoomToFit(400, 20)
                        } catch {}
                        shouldFitRef.current = false
                      }
                    }}
                    nodeCanvasObject={(node: unknown, ctx, globalScale) => {
                      const n = node as GraphNode & { on?: boolean }
                      const label = n.name || n.id
                      const fontSize = 12 / globalScale
                      ctx.fillStyle = colorByNode(n)
                      ctx.beginPath()
                      ctx.arc(n.x as number, n.y as number, 6, 0, 2 * Math.PI, false)
                      ctx.fill()
                      ctx.font = `${fontSize}px Inter, system-ui, sans-serif`
                      ctx.textAlign = 'left'
                      ctx.textBaseline = 'middle'
                      ctx.fillStyle = '#111827'
                      ctx.fillText(label, (n.x as number) + 8, n.y as number)
                    }}
                    onNodeClick={(node: unknown) => {
                      const n = node as GraphNode
                      const found = topology.components.find((c) => c.id === n.id) || null
                      setSelected(found)
                    }}
                  />
                ) : (
                  <Text c="dimmed" p="md">
                    Ready. Use Open Project… to load a folder.
                  </Text>
                )}
              </div>
            </Panel>

            {/* Resize Handle */}
            <PanelResizeHandle
              style={{ width: '4px', backgroundColor: '#e5e7eb', cursor: 'col-resize' }}
            />

            {/* Right Sidebar */}
            <Panel defaultSize={25} minSize={20} maxSize={40}>
              <div style={{ padding: '16px', height: '100%', backgroundColor: '#ffffff' }}>
                <ScrollArea h="100%">
                  <Stack gap="sm">
                    {conflicts.length > 0 && (
                      <>
                        <Group justify="space-between" align="center">
                          <Title order={6}>Conflicts</Title>
                          <Tooltip label="Copy all conflicts">
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              onClick={() => {
                                const allConflictsText = conflicts
                                  .map((conflict, idx) =>
                                    [
                                      `Conflict ${idx + 1}:`,
                                      `  Type: ${conflict.type}`,
                                      `  Severity: ${conflict.severity}`,
                                      `  Message: ${conflict.message}`,
                                      `  Components: ${conflict.components.join(', ')}`
                                    ].join('\n')
                                  )
                                  .join('\n\n')
                                copyToClipboard(allConflictsText)
                              }}
                            >
                              <IconCopy size={14} />
                            </ActionIcon>
                          </Tooltip>
                        </Group>
                        <ScrollArea h="25vh" style={{ minHeight: '120px' }}>
                          <Stack gap="xs">
                            {conflicts.map((conflict, idx) => (
                              <div
                                key={idx}
                                style={{
                                  padding: '8px',
                                  borderRadius: '4px',
                                  backgroundColor:
                                    conflict.severity === 'error'
                                      ? '#fef2f2'
                                      : conflict.severity === 'warning'
                                        ? '#fffbeb'
                                        : '#f0f9ff',
                                  border: `1px solid ${
                                    conflict.severity === 'error'
                                      ? '#fecaca'
                                      : conflict.severity === 'warning'
                                        ? '#fed7aa'
                                        : '#bae6fd'
                                  }`
                                }}
                              >
                                <Group gap="xs" mb="xs" justify="space-between">
                                  <Group gap="xs">
                                    <Badge
                                      color={
                                        conflict.severity === 'error'
                                          ? 'red'
                                          : conflict.severity === 'warning'
                                            ? 'yellow'
                                            : 'blue'
                                      }
                                      size="xs"
                                    >
                                      {conflict.severity}
                                    </Badge>
                                    <Text size="xs" c="dimmed">
                                      {conflict.type}
                                    </Text>
                                  </Group>
                                  <Tooltip label="Copy conflict details">
                                    <ActionIcon
                                      size="xs"
                                      variant="subtle"
                                      onClick={() => {
                                        const conflictText = [
                                          `Conflict: ${conflict.type}`,
                                          `Severity: ${conflict.severity}`,
                                          `Message: ${conflict.message}`,
                                          `Components: ${conflict.components.join(', ')}`,
                                          ...(conflict.blocksRegisterEditing
                                            ? ['BLOCKS REGISTER EDITING']
                                            : []),
                                          ...(conflict.affectedPins &&
                                          conflict.affectedPins.length > 0
                                            ? [`Affected pins: ${conflict.affectedPins.join(', ')}`]
                                            : []),
                                          ...(conflict.affectedAddresses &&
                                          conflict.affectedAddresses.length > 0
                                            ? [
                                                `Affected addresses: ${conflict.affectedAddresses.join(', ')}`
                                              ]
                                            : [])
                                        ].join('\n')
                                        copyToClipboard(conflictText)
                                      }}
                                    >
                                      <IconCopy size={12} />
                                    </ActionIcon>
                                  </Tooltip>
                                </Group>
                                <Text size="sm" fw={500}>
                                  {conflict.message}
                                </Text>
                                <Text size="xs" c="dimmed" mt="xs">
                                  Components: {conflict.components.join(', ')}
                                </Text>
                                {conflict.blocksRegisterEditing && (
                                  <Badge size="xs" color="red" mt="xs">
                                    BLOCKS REGISTER EDITING
                                  </Badge>
                                )}
                                {conflict.affectedPins && conflict.affectedPins.length > 0 && (
                                  <Text size="xs" c="dimmed">
                                    Affected pins: {conflict.affectedPins.join(', ')}
                                  </Text>
                                )}
                                {conflict.affectedAddresses &&
                                  conflict.affectedAddresses.length > 0 && (
                                    <Text size="xs" c="dimmed">
                                      Affected addresses: {conflict.affectedAddresses.join(', ')}
                                    </Text>
                                  )}
                              </div>
                            ))}
                          </Stack>
                        </ScrollArea>
                        <Divider />
                      </>
                    )}

                    <Group justify="space-between" align="center">
                      <Title order={6}>Details</Title>
                      {selected || selectedModuleId ? (
                        <Tooltip label="Copy details">
                          <ActionIcon
                            size="sm"
                            variant="subtle"
                            onClick={() => {
                              let details = ''
                              if (selected) {
                                const regs = (selected as any)?.metadata?.registers as
                                  | {
                                      name: string
                                      address: string
                                      bits: number
                                      value?: number
                                    }[]
                                  | undefined
                                details = [
                                  `Component: ${selected.name}`,
                                  `Type: ${selected.type}`,
                                  `ID: ${selected.id}`,
                                  `Pins: ${selected.pins?.join(', ') || 'None'}`,
                                  `Address: ${(selected as any).address || 'None'}`,
                                  `Bus: ${(selected as any).bus || 'None'}`,
                                  ...(regs
                                    ? regs.map(
                                        (r) =>
                                          `Register ${r.name} (${r.address}): ${r.value?.toString(16) || '0'} (${r.bits}-bit)`
                                      )
                                    : [])
                                ].join('\n')
                              } else if (selectedModuleId && moduleGraph) {
                                const mod = moduleGraph.modules.find(
                                  (m) => m.id === selectedModuleId
                                )
                                if (mod) {
                                  const deps = moduleGraph.dependencies.filter(
                                    (d) => d.source === mod.id
                                  )
                                  const dependents = moduleGraph.dependencies.filter(
                                    (d) => d.target === mod.id
                                  )
                                  const lines: string[] = []
                                  lines.push(`${mod.name} :: ${mod.path}`)
                                  if (mod.functions?.length)
                                    lines.push(`functions: ${mod.functions.join(', ')}`)
                                  if (mod.pins?.length) lines.push(`pins: ${mod.pins.join(', ')}`)
                                  if (mod.devices?.length)
                                    lines.push(`devices: ${mod.devices.join(', ')}`)
                                  if (deps.length)
                                    lines.push(
                                      `depends on: ${deps.map((d) => d.target).join(', ')}`
                                    )
                                  if (dependents.length)
                                    lines.push(
                                      `used by: ${dependents.map((d) => d.source).join(', ')}`
                                    )
                                  details = lines.join('\n')
                                }
                              }
                              copyToClipboard(details)
                            }}
                          >
                            <IconCopy size={14} />
                          </ActionIcon>
                        </Tooltip>
                      ) : null}
                    </Group>
                     <div style={{ height: 'calc(100vh - 200px)', display: 'flex', flexDirection: 'column' }}>
                       <ScrollArea style={{ flex: 1 }}>
                         <Stack gap="xs" style={{ paddingBottom: '20px' }}>
                           {selected ? (
                             <>
                               <div>
                                 <Text size="xs" c="dimmed">
                                   Name
                                 </Text>
                                 <Text fw={600}>{selected.name}</Text>
                               </div>
                               <div>
                                 <Text size="xs" c="dimmed">
                                   Type
                                 </Text>
                                 <Text fw={600}>{selected.type}</Text>
                               </div>
                               <div>
                                 <Text size="xs" c="dimmed">
                                   ID
                                 </Text>
                                 <Text
                                   style={{
                                     fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'
                                   }}
                                 >
                                   {selected.id}
                                 </Text>
                               </div>
                               {(() => {
                                 const regs = (selected as any)?.metadata?.registers as
                                   | { name: string; address: string; bits: number; value?: number }[]
                                   | undefined
                                 if (!regs || regs.length === 0) return null

                                 const editingBlocked = isRegisterEditingBlocked(selected.id)
                                 const componentConflicts = getConflictsForComponent(selected.id)

                                 return (
                                   <div>
                                     <Divider 
                                       label={
                                         <Group justify="space-between" style={{ width: '100%' }}>
                                           <Text size="xs" c="dimmed">Registers</Text>
                                           <Button
                                             size="xs"
                                             variant="subtle"
                                             onClick={() => setShowRegisters(!showRegisters)}
                                           >
                                             {showRegisters ? 'Collapse' : 'Expand'}
                                           </Button>
                                         </Group>
                                       } 
                                       my="sm" 
                                     />

                                     {showRegisters && (
                                       <>
                                         {editingBlocked.blocked && (
                                           <Alert icon={<IconAlertCircle size={16} />} color="red" mb="sm">
                                             <Text size="sm" fw={600}>
                                               Register editing blocked
                                             </Text>
                                             <Text size="xs" c="dimmed">
                                               {editingBlocked.reason}
                                             </Text>
                                           </Alert>
                                         )}

                                         {componentConflicts.length > 0 && (
                                           <Alert
                                             icon={<IconAlertCircle size={16} />}
                                             color="orange"
                                             mb="sm"
                                           >
                                             <Text size="sm" fw={600}>
                                               Conflicts detected
                                             </Text>
                                             <Stack gap="xs" mt="xs">
                                               {componentConflicts.map((conflict, idx) => (
                                                 <Text key={idx} size="xs">
                                                   <Badge
                                                     size="xs"
                                                     color={
                                                       conflict.severity === 'error'
                                                         ? 'red'
                                                         : conflict.severity === 'warning'
                                                           ? 'yellow'
                                                           : 'blue'
                                                     }
                                                     mr="xs"
                                                   >
                                                     {conflict.severity}
                                                   </Badge>
                                                   {conflict.message}
                                                 </Text>
                                               ))}
                                             </Stack>
                                           </Alert>
                                         )}

                                         <Stack gap="xs">
                                           {regs.map((r, idx) => (
                                             <div key={idx}>
                                               <Text size="sm" fw={600}>
                                                 {r.name}{' '}
                                                 <Text span size="xs" c="dimmed">
                                                   @ {r.address}
                                                 </Text>
                                               </Text>
                                               {r.bits <= 8 ? (
                                                 <Group gap="xs">
                                                   {Array.from({ length: r.bits }).map((_, bit) => {
                                                     const bitIndex = r.bits - 1 - bit
                                                     const on = ((r.value ?? 0) >> bitIndex) & 1
                                                     return (
                                                       <Button
                                                         size="xs"
                                                         key={bit}
                                                         variant={on ? 'filled' : 'outline'}
                                                         disabled={editingBlocked.blocked}
                                                         onClick={() => {
                                                           if (!editingBlocked.blocked) {
                                                             const newVal = on
                                                               ? (r.value ?? 0) & ~(1 << bitIndex)
                                                               : (r.value ?? 0) | (1 << bitIndex)
                                                             setRegisterValue(selected.id, idx, newVal)
                                                           }
                                                         }}
                                                       >
                                                         {bitIndex}
                                                       </Button>
                                                     )
                                                   })}
                                                 </Group>
                                               ) : (
                                                 <Text size="xs" c="dimmed">
                                                   {r.bits}-bit register
                                                 </Text>
                                               )}
                                             </div>
                                           ))}
                                         </Stack>
                                       </>
                                     )}
                                   </div>
                                 )
                               })()}
                             </>
                           ) : selectedModuleId && moduleGraph ? (
                          (() => {
                            const mod = moduleGraph.modules.find((m) => m.id === selectedModuleId)
                            if (!mod) return <Text c="dimmed">Select a node to view details.</Text>
                            const deps = moduleGraph.dependencies.filter((d) => d.source === mod.id)
                            const dependents = moduleGraph.dependencies.filter(
                              (d) => d.target === mod.id
                            )
                             return (
                               <Stack gap="xs">
                                 <Group justify="space-between" align="center">
                                   <Title order={6}>Module Details</Title>
                                   <Tooltip label="Copy module details">
                                     <ActionIcon
                                       size="sm"
                                       variant="subtle"
                                       onClick={() => {
                                         const lines: string[] = []
                                         lines.push(`${mod.name} :: ${mod.path}`)
                                         if (mod.functions?.length)
                                           lines.push(`functions: ${mod.functions.join(', ')}`)
                                         if (mod.pins?.length)
                                           lines.push(`pins: ${mod.pins.join(', ')}`)
                                         if (mod.devices?.length)
                                           lines.push(`devices: ${mod.devices.join(', ')}`)
                                         if (deps.length)
                                           lines.push(
                                             `depends on: ${deps.map((d) => d.target).join(', ')}`
                                           )
                                         if (dependents.length)
                                           lines.push(
                                             `used by: ${dependents.map((d) => d.source).join(', ')}`
                                           )
                                         copyToClipboard(lines.join('\n'))
                                       }}
                                     >
                                       <IconCopy size={14} />
                                     </ActionIcon>
                                   </Tooltip>
                                 </Group>
                                 <div>
                                   <Text size="xs" c="dimmed">
                                     Name
                                   </Text>
                                   <Text fw={600}>{mod.name}</Text>
                                 </div>
                                 <div>
                                   <Text size="xs" c="dimmed">
                                     Path
                                   </Text>
                                   <Text
                                     style={{
                                       fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'
                                     }}
                                   >
                                     {mod.path}
                                   </Text>
                                 </div>
                                 
                                 <Divider 
                                   label={
                                     <Group justify="space-between" style={{ width: '100%' }}>
                                       <Text size="xs" c="dimmed">Module Information</Text>
                                       <Button
                                         size="xs"
                                         variant="subtle"
                                         onClick={() => setShowModuleDetails(!showModuleDetails)}
                                       >
                                         {showModuleDetails ? 'Collapse' : 'Expand'}
                                       </Button>
                                     </Group>
                                   } 
                                   my="sm" 
                                 />
                                 
                                 {showModuleDetails && (
                                   <>
                                     {mod.functions?.length ? (
                                       <div>
                                         <Divider label="Functions" my="sm" />
                                         <Stack gap="xs">
                                           {mod.functions.map((fn, i) => (
                                             <Text key={i} size="sm">
                                               {fn}
                                             </Text>
                                           ))}
                                         </Stack>
                                       </div>
                                     ) : null}
                                     {mod.pins?.length ? (
                                       <div>
                                         <Divider label="Pins" my="sm" />
                                         <Text size="sm">{mod.pins.join(', ')}</Text>
                                       </div>
                                     ) : null}
                                     {mod.devices?.length ? (
                                       <div>
                                         <Divider label="Devices" my="sm" />
                                         <Text size="sm">{mod.devices.join(', ')}</Text>
                                       </div>
                                     ) : null}
                                     {deps.length ? (
                                       <div>
                                         <Divider label="Depends on" my="sm" />
                                         <Stack gap="xs">
                                           {deps.map((d, i) => (
                                             <Text key={i} size="sm">
                                               {d.target} {d.type !== 'dependency' ? `(${d.type})` : ''}
                                             </Text>
                                           ))}
                                         </Stack>
                                       </div>
                                     ) : null}
                                     {dependents.length ? (
                                       <div>
                                         <Divider label="Used by" my="sm" />
                                         <Stack gap="xs">
                                           {dependents.map((d, i) => (
                                             <Text key={i} size="sm">
                                               {d.source} {d.type !== 'dependency' ? `(${d.type})` : ''}
                                             </Text>
                                           ))}
                                         </Stack>
                                       </div>
                                     ) : null}
                                   </>
                                 )}
                               </Stack>
                             )
                          })()
                        ) : (
                          <Text c="dimmed">Select a node to view details.</Text>
                        )}
                      </Stack>
                    </ScrollArea>
                  </div>
                </Stack>
              </ScrollArea>
            </div>
          </Panel>
          </PanelGroup>
        </div>
      </div>
    </ErrorBoundary>
  )
}

export default App
