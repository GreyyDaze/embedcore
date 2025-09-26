/// <reference types="vite/client" />

interface Window {
  electron: ElectronAPI
  api: {
    parseProject: (projectPath?: string) => Promise<{
      components: { id: string; name: string; type: 'I2C' | 'SPI' | 'GPIO' | 'UART' | 'ADC' | 'PWM' | 'BUS' | 'MCU' | 'OTHER' }[]
      connections: { source: string; target: string; label?: string }[]
    } | null>
    onRequestOpenProject: (cb: () => void) => void
    getLastProjectRoot: () => Promise<string | null>
    readFileTree: (projectPath?: string) => Promise<{
      name: string
      path: string
      type: 'file' | 'dir'
      children?: any[]
    } | null>
  }
}
