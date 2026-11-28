// Private upstream formats are admitted only at the adapter boundary.
export type Source = Record<string, any>;
export interface Rect { x: number; y: number; width: number; height: number }
export interface AssetRef { type: 'slice' | 'snapshot' | 'image'; format: string; url: string; fillIndex?: number; sourceField: string }
export interface DesignNode {
  id: string; sourceId: string | null; identityStability: 'source-id' | 'revision-only'; sourcePointer: string;
  name: string; type: string; text: string | null; visible: boolean; raw: Source;
  frame: Rect | null; parentId: string | null; assets: AssetRef[];
  [key: string]: any;
}
export interface SelectionOptions {
  nodeId?: string; maxDepth?: number; maxNodes?: number; includeHidden?: boolean; cssUnit?: 'px' | 'rpx';
  cssLayout?: 'absolute' | 'auto'; format?: 'full' | 'compact'; fields?: string[]; maxTextLength?: number; cursor?: string;
}
export interface RequestOptions { forceRefresh?: boolean; signal?: AbortSignal }
export interface DdsStatus {
  available: boolean; reason?: string; message?: string; stage?: string;
  upstreamCode?: string; httpStatus?: number; retryable?: boolean; suggestedAction?: string;
  webEntry?: { status: number; scope: 'latest-design'; message: string };
}
