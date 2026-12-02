export interface RequestContext {
  userId: string;
  tenantId: string;
  branchMode: 'SINGLE' | 'MULTI';
  activeFactoryId: string | null;
  accessibleFactoryIds: string[];
  roles: string[];
  permissions: string[];
  /** Server-only A2 mode. Never serialized into current Web/Native auth DTOs. */
  authorizationMode?: 'LEGACY' | 'SHADOW';
  /** Internal optimistic fence for target mutation transactions. */
  authorizationRevision?: string;
}

export interface RequestWithContext {
  requestContext?: RequestContext;
}
