import { ElectronAPI } from '@electron-toolkit/preload'

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      parseProject: (projectPath?: string) => Promise<{
        topology: {
          components: { id: string; name: string; type: 'I2C' | 'SPI' | 'GPIO' | 'UART' | 'ADC' | 'PWM' | 'BUS' | 'MCU' | 'OTHER'; pins?: string[]; address?: string; bus?: string; metadata?: any }[]
          connections: { source: string; target: string; label?: string }[]
        }
        conflicts: {
          type: 'duplicate_i2c_address' | 'duplicate_spi_cs' | 'gpio_conflict' | 'bus_conflict'
          severity: 'error' | 'warning' | 'info'
          message: string
          components: string[]
        }[]
      } | null>
      onRequestOpenProject: (cb: () => void) => void
      getLastProjectRoot: () => Promise<string | null>
      readFileTree: (projectPath?: string) => Promise<{
        name: string
        path: string
        type: 'file' | 'dir'
        children?: any[]
      } | null>
      getModuleGraph: (projectPath?: string) => Promise<{
        modules: {
          id: string
          name: string
          path: string
          type: 'file' | 'module' | 'library'
          functions: string[]
          pins: string[]
          devices: string[]
          metadata: any
        }[]
        dependencies: {
          source: string
          target: string
          type: 'include' | 'call' | 'dependency'
          label?: string
          metadata: any
        }[]
      } | null>
    }
  }
}
