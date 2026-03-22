/**
 * Type declarations for @mcp-ui/server
 * Workaround: the package's dist/index.d.ts re-exports from './src/index'
 * without a .js extension, which breaks moduleResolution: NodeNext.
 */
declare module '@mcp-ui/server' {
  export interface HTMLTextContent {
    uri: string;
    mimeType: string;
    text: string;
  }

  export interface Base64BlobContent {
    uri: string;
    mimeType: string;
    blob: string;
  }

  export interface UIResource {
    type: 'resource';
    resource: HTMLTextContent | Base64BlobContent;
    annotations?: Record<string, unknown>;
    _meta?: Record<string, unknown>;
  }

  export interface CreateUIResourceOptions {
    uri: `ui://${string}`;
    content:
      | { type: 'rawHtml'; htmlString: string }
      | { type: 'url'; url: string };
    encoding?: string;
  }

  export interface UIActionResult {
    type: string;
    [key: string]: unknown;
  }

  export interface UIActionResultToolCall extends UIActionResult {
    type: 'toolCall';
    toolName: string;
    params: Record<string, unknown>;
  }

  export interface UIActionResultPrompt extends UIActionResult {
    type: 'prompt';
    prompt: string;
  }

  export interface UIActionResultLink extends UIActionResult {
    type: 'link';
    url: string;
  }

  export interface UIActionResultNotification extends UIActionResult {
    type: 'notification';
    message: string;
  }

  export interface UIActionResultIntent extends UIActionResult {
    type: 'intent';
  }

  export function createUIResource(options: CreateUIResourceOptions): UIResource;
  export function postUIActionResult(result: UIActionResult): void;
  export function uiActionResultToolCall(
    toolName: string,
    params: Record<string, unknown>
  ): UIActionResultToolCall;
  export function uiActionResultPrompt(prompt: string): UIActionResultPrompt;
  export function uiActionResultLink(url: string): UIActionResultLink;
  export function uiActionResultNotification(
    message: string
  ): UIActionResultNotification;
  export function uiActionResultIntent(): UIActionResultIntent;

  export const InternalMessageType: {
    UI_MESSAGE_RECEIVED: string;
    UI_MESSAGE_RESPONSE: string;
    UI_SIZE_CHANGE: string;
    UI_LIFECYCLE_IFRAME_READY: string;
    UI_LIFECYCLE_IFRAME_RENDER_DATA: string;
  };

  export const ReservedUrlParams: {
    readonly WAIT_FOR_RENDER_DATA: 'waitForRenderData';
  };
}
