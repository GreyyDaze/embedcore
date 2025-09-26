# EmbedCore

A professional desktop application for visualizing embedded system hardware topology, analyzing project structures, and detecting conflicts. Built with Electron, React, and TypeScript to complement the Embedder CLI ecosystem.

## 🎯 Purpose

EmbedCore fills the "visualization gap" in embedded development by providing an intuitive desktop interface for understanding complex hardware relationships, register states, and project dependencies. While Embedder CLI excels at autonomous code generation and hardware testing, EmbedCore helps engineers **understand** their systems through interactive visualization and analysis.

## ✨ Core Features

### 🔧 Hardware Topology Visualization
- **Interactive 2D Force Graph**: Visualize components (MCU, sensors, actuators, buses) and their connections
- **Real-time Updates**: Graph updates instantly when register values change
- **Zoom & Pan Controls**: Navigate large hardware topologies with ease
- **Auto-fit**: Graph automatically fits to view on project load and register changes
- **Hierarchical Structure**: Organize GPIO pins under central hub with proper device nesting
- **Smart Device Naming**: "Device 1", "Device 2" for conflicts; macro names for defined pins

### 📊 Register Map Explorer
- **Interactive Bit Editor**: Toggle individual bits in component registers
- **Visual Feedback**: GPIO nodes change color based on their state (green=ON, gray=OFF)
- **Real Project Data**: Uses actual register values from firmware code, not mock data
- **Multi-bit Registers**: Support for registers of different bit widths
- **Conflict-Aware Editing**: Block editing when conflicts exist, show clear error messages
- **Context-Sensitive Controls**: Different editing rules for GPIO, SPI, I2C, and UART

### 🗂️ Project Structure Analyzer
- **File Tree Browser**: Navigate through project files with collapsible sections
- **Multi-platform Support**: Arduino (.ino), STM32 (.ioc), ESP32 (sdkconfig)
- **Module & Dependency Analysis**: Browse project files, modules, and dependencies
- **Dependency Graph Visualization**: Visual representation of module relationships
- **Real-time Module Updates**: Modules section refreshes when new project is opened
- **Module Search**: Search functionality for modules and files

### ⚠️ Advanced Conflict Detection
- **Duplicate I2C Addresses**: Identifies multiple devices using the same I2C address
- **Duplicate SPI CS Pins**: Detects multiple devices using the same chip select pin
- **GPIO Pin Conflicts**: Warns about GPIO pins used by multiple components
- **UART Pin Conflicts**: New detection for TX/RX pin conflicts
- **Bus Conflicts**: Information about multiple buses of the same type
- **Severity Indicators**: Color-coded badges (red=error, yellow=warning, blue=info)
- **Conflict-Aware UI**: Disable register editing buttons when conflicts exist
- **Detailed Conflict Information**: Show affected pins, addresses, and blocking status

### 🎨 Professional UI/UX
- **Mantine Design System**: Modern, accessible interface components
- **Resizable Panels**: Drag to resize left and right sidebars
- **Collapsible Sections**: Expandable/collapsible sections in sidebars and details panel
- **Scrollable Areas**: Proper scrollbars for all sections (conflicts, details, registers, modules)
- **Copy Functionality**: Copy buttons for conflicts, details, graph, components, and modules
- **Loading States**: Visual feedback during module loading and project parsing
- **Error Boundaries**: Graceful error handling with copy error details functionality
- **Keyboard Shortcuts**: Cmd/Ctrl+O to open projects

## 🚀 Getting Started

### Prerequisites
- Node.js 18+ and Yarn
- macOS, Windows, or Linux

### Installation
```bash
# Clone the repository
git clone <repository-url>
cd embedcore

# Install dependencies
yarn install

# Start development server
yarn dev
```

### Building for Production
```bash
# Build the application
yarn build

# Package for distribution
yarn dist
```

## 🧪 Testing

### Quick Test
1. Start the application with `yarn dev`
2. Click "Open Project..." or use Cmd/Ctrl+O
3. Select a folder containing embedded project files
4. Explore the generated hardware topology

### Supported Project Types

#### Arduino Projects
- **Files**: `.ino`, `.h`, `.cpp`
- **Detection**: `Wire.begin()`, `SPI.begin()`, `Serial.begin()`, `pinMode()`, `digitalWrite()`
- **I2C Devices**: `Wire.beginTransmission(0x68)` → I2C Device 0x68
- **SPI Devices**: `digitalWrite(CS_PIN, HIGH)` → SPI Device with CS pin

#### STM32 Projects
- **Files**: `.ioc`, `.c`, `.h`
- **Detection**: GPIO configuration from `.ioc`, `HAL_GPIO_WritePin()` calls
- **GPIO Pins**: Configured as outputs in `.ioc` file
- **Buses**: I2C, SPI, UART from `.ioc` configuration

#### ESP32 Projects
- **Files**: `sdkconfig`, `.c`, `.h`
- **Detection**: `gpio_set_direction()`, `gpio_set_level()`, enabled peripherals
- **GPIO Pins**: Output pins with initial states
- **Buses**: Enabled I2C/SPI/UART from `sdkconfig`

### Example Test Projects

#### Arduino Demo
```cpp
#include <Wire.h>
#include <SPI.h>

#define CS_PIN 10

void setup() {
  Wire.begin(); // I2C bus
  SPI.begin(); // SPI bus
  Serial.begin(9600); // UART
  
  pinMode(13, OUTPUT); // LED
  pinMode(12, OUTPUT); // Relay
  pinMode(CS_PIN, OUTPUT); // SPI CS
  
  digitalWrite(13, HIGH); // LED ON
  digitalWrite(12, LOW);  // Relay OFF
  digitalWrite(CS_PIN, HIGH); // CS HIGH
}

void loop() {
  Wire.beginTransmission(0x68); // I2C device
  // ... rest of code
}
```

**Expected Graph:**
```
MCU
├── GPIO 13 (LED) ← toggle ON/OFF
├── GPIO 12 (Relay) ← toggle ON/OFF
├── I2C Bus
│   └── I2C Device 0x68
├── SPI Bus
│   └── SPI Device CS10
└── UART
```

#### ESP32 Demo
```c
#include "driver/gpio.h"

void app_main(void) {
  gpio_set_direction(GPIO_NUM_2, GPIO_MODE_OUTPUT); // LED
  gpio_set_direction(GPIO_NUM_4, GPIO_MODE_OUTPUT); // Relay
  
  gpio_set_level(GPIO_NUM_2, 1); // LED ON
  gpio_set_level(GPIO_NUM_4, 0); // Relay OFF
}
```

**Expected Graph:**
```
MCU
├── GPIO 2 (LED) ← toggle ON/OFF
├── GPIO 4 (Relay) ← toggle ON/OFF
├── I2C Bus
├── SPI Bus
└── UART
```

## 🏗️ Architecture

### Technology Stack
- **Frontend**: React 18 + TypeScript + Vite
- **Desktop**: Electron with IPC communication
- **UI Library**: Mantine (components, hooks, notifications)
- **Graph Visualization**: react-force-graph-2d
- **State Management**: React hooks + Zustand
- **Data Validation**: Zod schemas
- **File Processing**: Node.js fs + fast-glob
- **Resizable Panels**: react-resizable-panels
- **Icons**: @tabler/icons-react

### Project Structure
```
src/
├── main/                    # Electron main process
│   ├── parsers/            # Project parsers (Arduino, STM32, ESP32)
│   │   ├── arduino.ts      # Arduino .ino/.h/.cpp parsing
│   │   ├── stm32.ts        # STM32 .ioc/.c/.h parsing
│   │   └── esp32.ts        # ESP32 sdkconfig/.c/.h parsing
│   ├── conflict-detector.ts # Conflict detection logic
│   ├── dependency-analyzer.ts # Module dependency analysis
│   └── index.ts            # Main process entry point
├── preload/                # Electron preload script
│   ├── index.ts           # Preload implementation
│   └── index.d.ts         # TypeScript declarations
├── renderer/               # React frontend
│   └── src/
│       ├── App.tsx        # Main React component
│       ├── main.tsx       # React entry point
│       └── components/    # React components
└── shared/                 # Shared types and schemas
    └── schemas.ts         # Zod schemas and types
```

### Data Flow
1. **Project Selection**: User selects folder → IPC to main process
2. **Parsing**: Main process runs parsers → extracts components/connections
3. **Conflict Detection**: Analyzes topology → identifies conflicts
4. **Dependency Analysis**: Analyzes project files → builds module graph
5. **Rendering**: React renders graph → user interacts with nodes
6. **Register Updates**: User toggles bits → graph updates in real-time
7. **State Persistence**: UI state saved to localStorage → restored on restart

## 🔧 Development

### Key Components

#### Parsers
- **Arduino Parser**: Detects buses, GPIO pins, I2C addresses, SPI CS pins with conflict handling
- **STM32 Parser**: Reads `.ioc` files, detects GPIO outputs, HAL calls
- **ESP32 Parser**: Parses `sdkconfig`, detects GPIO directions and levels

#### Conflict Detector
- **Duplicate Detection**: I2C addresses, SPI CS pins, UART pins
- **Pin Conflicts**: GPIO pins used by multiple components
- **Bus Analysis**: Multiple buses of same type
- **Conflict-Aware UI**: Block register editing when conflicts exist

#### Dependency Analyzer
- **Module Discovery**: Scan project files and build module graph
- **Include Resolution**: Map header files to implementation files
- **Dependency Tracking**: Track file dependencies and function calls
- **Self-Dependency Prevention**: Avoid circular dependencies

#### Graph Visualization
- **Force-directed Layout**: Automatic node positioning
- **Interactive Controls**: Zoom, pan, select modes
- **Real-time Updates**: Node colors change with register states
- **Hierarchical Structure**: Organize components under buses and pins


## 🎯 Roadmap

### Completed ✅
- [x] Hardware topology visualization with hierarchical structure
- [x] Register map explorer with conflict-aware bit editor
- [x] Project structure analyzer with file tree browser
- [x] Advanced conflict detection system (I2C, SPI, GPIO, UART)
- [x] Multi-platform parser support (Arduino, STM32, ESP32)
- [x] Professional UI with Mantine and resizable panels
- [x] Module & dependency analyzer with graph visualization
- [x] Real-time module updates and search functionality
- [x] Copy functionality throughout the application
- [x] Collapsible sections and scrollable areas
- [x] Error boundaries and loading states
- [x] Project persistence and state management
- [x] Arduino self-dependency fixes and header mapping

### Future Enhancements 🚀
- [ ] Real-time MCU communication
- [ ] Datasheet integration and component library browser
- [ ] Export/import project configurations
- [ ] Advanced conflict resolution suggestions
- [ ] Performance optimization for large projects
- [ ] Plugin system for custom parsers
- [ ] Integration with popular IDEs (VS Code, PlatformIO)
- [ ] Hardware simulation and testing capabilities
