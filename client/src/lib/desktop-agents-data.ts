import catalog from '@/data/agent-tools.json'
import type { AgentSetupBridge } from '../../../shared/agent-setup'

export type Tool = typeof catalog[number]

const featured = ['claude', 'cline', 'opencode', 'codex', 'continue', 'aider']
export const tools = [...featured.map(id => catalog.find(tool => tool.id === id)!), ...catalog.filter(tool => !featured.includes(tool.id))]
export const surfaces: Record<string, string> = {
  cline: 'Editor', continue: 'Editor', roo: 'Editor', cursor: 'Editor', generic: 'API',
  kilo: 'Editor / CLI', opencode: 'CLI / Desktop', goose: 'CLI / Desktop', zcode: 'Desktop / CLI',
  reasonix: 'CLI / Desktop', openclaw: 'Agent', hermes: 'Agent', dyad: 'Desktop',
}

export function desktopAgentBridge() {
  return (window as Window & { __APP_AGENT_SETUP__?: AgentSetupBridge }).__APP_AGENT_SETUP__
}
