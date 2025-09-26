import fs from 'fs'
import path from 'path'
import { ModuleGraph, createEmptyModuleGraph, ModuleNode, ModuleEdge } from '../shared/schemas'

interface FileInfo {
  path: string
  name: string
  content: string
  includes: string[]
  functions: string[]
  calls: string[]
}

export function analyzeProjectDependencies(projectRoot: string): ModuleGraph {
  const graph = createEmptyModuleGraph()
  const files = scanProjectFiles(projectRoot)
  const fileMap = new Map<string, FileInfo>()

  // Parse each file
  files.forEach(filePath => {
    const content = fs.readFileSync(filePath, 'utf8')
    const fileInfo = parseFile(filePath, content)
    fileMap.set(filePath, fileInfo)
  })

  // Create module nodes
  fileMap.forEach((fileInfo, filePath) => {
    const moduleNode: ModuleNode = {
      id: path.basename(filePath, path.extname(filePath)),
      name: path.basename(filePath),
      path: filePath,
      type: 'file',
      functions: fileInfo.functions,
      pins: extractPinsFromFile(fileInfo.content),
      devices: extractDevicesFromFile(fileInfo.content),
      metadata: {
        lineCount: fileInfo.content.split('\n').length,
        includes: fileInfo.includes,
        calls: fileInfo.calls
      }
    }
    graph.modules.push(moduleNode)
  })

  // Build header-to-implementation mapping
  const headerToImplMap = new Map<string, string>()
  const implToHeaderMap = new Map<string, string>()
  
  fileMap.forEach((_, filePath) => {
    const ext = path.extname(filePath).toLowerCase()
    const basename = path.basename(filePath, ext)
    
    if (['.cpp', '.c', '.cxx', '.cc'].includes(ext)) {
      // This is an implementation file
      const headerPath = path.join(path.dirname(filePath), `${basename}.h`)
      if (fs.existsSync(headerPath)) {
        headerToImplMap.set(headerPath, filePath)
        implToHeaderMap.set(filePath, headerPath)
      }
    }
  })

  // Create dependency edges
  fileMap.forEach((fileInfo, filePath) => {
    const sourceId = path.basename(filePath, path.extname(filePath))
    
    // Include dependencies - map headers to their implementation files
    fileInfo.includes.forEach(includePath => {
      // Try to resolve the include path to a full file path
      const resolvedPath = resolveIncludePath(filePath, includePath, projectRoot)
      
      if (resolvedPath && fileMap.has(resolvedPath)) {
        // If it's a header file, check if it has a corresponding implementation
        const ext = path.extname(resolvedPath).toLowerCase()
        let targetPath = resolvedPath
        
        if (['.h', '.hpp'].includes(ext)) {
          // Try to find the corresponding .cpp file
          const implPath = headerToImplMap.get(resolvedPath)
          if (implPath && fileMap.has(implPath)) {
            targetPath = implPath
          }
        }
        
        const targetId = path.basename(targetPath, path.extname(targetPath))
        
        // Skip self-dependencies (file including its own header)
        if (sourceId !== targetId) {
          const edge: ModuleEdge = {
            source: sourceId,
            target: targetId,
            type: 'include',
            label: 'includes',
            metadata: { includePath, resolvedPath: targetPath }
          }
          graph.dependencies.push(edge)
        }
      }
    })

    // Function call dependencies
    fileInfo.calls.forEach(call => {
      const targetId = call
      if (graph.modules.find(m => m.id === targetId)) {
        const edge: ModuleEdge = {
          source: sourceId,
          target: targetId,
          type: 'call',
          label: 'calls',
          metadata: { function: call }
        }
        graph.dependencies.push(edge)
      }
    })
  })

  return graph
}

function scanProjectFiles(projectRoot: string): string[] {
  const files: string[] = []
  const extensions = ['.c', '.cpp', '.h', '.hpp', '.ino', '.cxx', '.cc']
  
  function scanDir(dir: string) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true })
      entries.forEach(entry => {
        const fullPath = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          // Skip common build/dependency directories
          if (!['node_modules', '.git', 'build', 'dist', 'out', '.vscode', '.idea'].includes(entry.name)) {
            scanDir(fullPath)
          }
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase()
          if (extensions.includes(ext)) {
            files.push(fullPath)
          }
        }
      })
    } catch (error) {
      console.warn(`Could not scan directory ${dir}:`, error)
    }
  }
  
  scanDir(projectRoot)
  return files
}

function parseFile(filePath: string, content: string): FileInfo {
  const lines = content.split('\n')
  const includes: string[] = []
  const functions: string[] = []
  const calls: string[] = []

  lines.forEach(line => {
    const trimmed = line.trim()
    
    // Extract includes
    const includeMatch = trimmed.match(/^#include\s*[<"]([^>"]+)[>"]/)
    if (includeMatch) {
      includes.push(includeMatch[1])
    }

    // Extract function definitions
    const funcMatch = trimmed.match(/^(?:static\s+)?(?:inline\s+)?(?:const\s+)?(?:volatile\s+)?(?:unsigned\s+)?(?:signed\s+)?(?:long\s+)?(?:short\s+)?(?:int\s+)?(?:char\s+)?(?:float\s+)?(?:double\s+)?(?:void\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/)
    if (funcMatch) {
      functions.push(funcMatch[1])
    }

    // Extract function calls (simplified)
    const callMatch = trimmed.match(/([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/)
    if (callMatch && !trimmed.startsWith('//') && !trimmed.startsWith('/*')) {
      const funcName = callMatch[1]
      // Skip common keywords and built-ins
      if (!['if', 'for', 'while', 'switch', 'return', 'sizeof', 'malloc', 'free', 'printf', 'scanf'].includes(funcName)) {
        calls.push(funcName)
      }
    }
  })

  return {
    path: filePath,
    name: path.basename(filePath),
    content,
    includes,
    functions,
    calls
  }
}

function extractPinsFromFile(content: string): string[] {
  const pins: string[] = []
  
  // Arduino patterns
  const pinModeMatches = content.match(/pinMode\s*\(\s*([A-Za-z_][A-Za-z0-9_]*|\d+)\s*,/g) || []
  pinModeMatches.forEach(match => {
    const pinMatch = match.match(/pinMode\s*\(\s*([A-Za-z_][A-Za-z0-9_]*|\d+)\s*,/)
    if (pinMatch) {
      pins.push(pinMatch[1])
    }
  })

  // STM32 patterns
  const gpioMatches = content.match(/GPIO[ABCDEFGH]\d+/g) || []
  pins.push(...gpioMatches)

  // ESP32 patterns
  const espGpioMatches = content.match(/GPIO_NUM_\d+/g) || []
  pins.push(...espGpioMatches)

  return [...new Set(pins)] // Remove duplicates
}

function resolveIncludePath(sourceFilePath: string, includeFileName: string, projectRoot: string): string | null {
  // Try to resolve relative to source file
  const relativePath = path.resolve(path.dirname(sourceFilePath), includeFileName)
  if (fs.existsSync(relativePath)) {
    return relativePath
  }
  
  // Try to resolve relative to project root (for library includes)
  const projectRootPath = path.resolve(projectRoot, includeFileName)
  if (fs.existsSync(projectRootPath)) {
    return projectRootPath
  }
  
  // Try common include patterns
  const sourceDir = path.dirname(sourceFilePath)
  const possiblePaths = [
    path.join(sourceDir, includeFileName),
    path.join(projectRoot, 'lib', includeFileName),
    path.join(projectRoot, 'src', includeFileName),
    path.join(projectRoot, 'include', includeFileName)
  ]
  
  for (const possiblePath of possiblePaths) {
    if (fs.existsSync(possiblePath)) {
      return possiblePath
    }
  }
  
  return null
}

function extractDevicesFromFile(content: string): string[] {
  const devices: string[] = []
  
  // I2C devices
  const i2cMatches = content.match(/Wire\.beginTransmission\s*\(\s*(0x[0-9a-fA-F]+|\d+)\s*\)/g) || []
  i2cMatches.forEach(match => {
    const addrMatch = match.match(/Wire\.beginTransmission\s*\(\s*(0x[0-9a-fA-F]+|\d+)\s*\)/)
    if (addrMatch) {
      devices.push(`I2C_${addrMatch[1]}`)
    }
  })

  // SPI devices
  const spiMatches = content.match(/SPI\.begin\s*\(/g) || []
  if (spiMatches.length > 0) {
    devices.push('SPI_BUS')
  }

  // UART devices
  const uartMatches = content.match(/Serial\.begin\s*\(/g) || []
  if (uartMatches.length > 0) {
    devices.push('UART_BUS')
  }

  return [...new Set(devices)] // Remove duplicates
}
