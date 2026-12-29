import type { IncomingMessage, ServerResponse } from 'node:http'

export interface AgentHandlerOptions {
  token?: string
  allowAny?: boolean
  extraOrigins?: string[]
  platform?: string
  launch: (target: string, args?: string) => void
  log?: (message: string) => void
}

export type AgentRequestHandler = (
  req: IncomingMessage,
  res: ServerResponse,
) => Promise<void>

export function createAgentHandler(options: AgentHandlerOptions): AgentRequestHandler
