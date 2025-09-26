import './assets/main.css'
import '@mantine/core/styles.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { MantineProvider } from '@mantine/core'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider defaultColorScheme="light" theme={{ fontFamily: 'Inter, system-ui, sans-serif', defaultRadius: 'md', primaryColor: 'blue' }}>
      <App />
    </MantineProvider>
  </StrictMode>
)
