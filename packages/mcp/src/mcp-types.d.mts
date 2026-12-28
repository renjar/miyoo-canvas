export type JsonRecord = Record<string, any>;

export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
    additionalProperties?: boolean;
  };
}

export interface McpToolContext {
  project: string;
  origin: URL;
  profile?: string;
  miyooHomeDir?: string;
  serverScript?: string;
  canvasDist?: string;
  trustedCaller?: any;
  registeredAgentId?: string | null;
  getClientDisplayName?: (() => string | null) | null;
  getClientType?: (() => string | null) | null;
  getLeaseToken?: (() => string | null) | null;
  ensureRegistered?: ((force?: boolean) => Promise<boolean>) | null;
  enqueuePresence: (task: () => Promise<any>) => Promise<any>;
  runSerializedWrite: <T>(task: () => Promise<T>) => Promise<T>;
  waitForPendingWrite: () => Promise<any>;
  report: (agent: any, remove?: boolean, retried?: boolean) => Promise<any>;
  requestPreviews: (pathname: string, options?: Record<string, any>, retried?: boolean) => Promise<any>;
  loadGuideText: () => string;
  miniappRuntime?: any;
  plannedQueues: Map<string, any>;
  activeGeneratingTargets: Map<string, any>;
  noAutoRelayBoards: Map<string, any>;
}
