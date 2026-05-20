import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import {
  EVT_AI_STREAM,
  type AIConversation,
  type AIMessage,
  type AIProviderConfig,
  type AIStreamEvent,
  type McpServerConfig,
  type McpTool,
  type NewAIConversation,
} from "@/types/ipc";

export const aiChatApi = {
  listProviders: (): Promise<AIProviderConfig[]> => invoke("ai_list_providers"),
  saveProvider: (provider: AIProviderConfig): Promise<AIProviderConfig[]> =>
    invoke("ai_save_provider", { provider }),
  deleteProvider: (id: string): Promise<AIProviderConfig[]> =>
    invoke("ai_delete_provider", { id }),
  testProvider: (id: string): Promise<string> =>
    invoke("ai_test_provider", { id }),

  listConversations: (projectId: string): Promise<AIConversation[]> =>
    invoke("ai_list_conversations", { projectId }),
  getConversation: (id: string): Promise<AIConversation | null> =>
    invoke("ai_get_conversation", { id }),
  createConversation: (input: NewAIConversation): Promise<AIConversation> =>
    invoke("ai_create_conversation", { input }),
  renameConversation: (id: string, title: string): Promise<void> =>
    invoke("ai_rename_conversation", { id, title }),
  deleteConversation: (id: string): Promise<void> =>
    invoke("ai_delete_conversation", { id }),

  listMessages: (conversationId: string): Promise<AIMessage[]> =>
    invoke("ai_list_messages", { conversationId }),
  sendMessage: (conversationId: string, content: string): Promise<string> =>
    invoke("ai_send_message", { conversationId, content }),
  cancelStream: (streamId: string): Promise<void> =>
    invoke("ai_cancel_stream", { streamId }),

  listMcpServers: (): Promise<McpServerConfig[]> => invoke("mcp_list_servers"),
  saveMcpServer: (server: McpServerConfig): Promise<McpServerConfig[]> =>
    invoke("mcp_save_server", { server }),
  deleteMcpServer: (id: string): Promise<McpServerConfig[]> =>
    invoke("mcp_delete_server", { id }),
  startMcpServer: (id: string): Promise<McpTool[]> =>
    invoke("mcp_start_server", { id }),
  stopMcpServer: (id: string): Promise<void> =>
    invoke("mcp_stop_server", { id }),
  listMcpTools: (serverId: string): Promise<McpTool[]> =>
    invoke("mcp_list_tools", { serverId }),
};

/** Subscribe to streaming chat chunks. Caller filters by `stream_id`. */
export function onAIStream(
  handler: (event: AIStreamEvent) => void,
): Promise<UnlistenFn> {
  return listen<AIStreamEvent>(EVT_AI_STREAM, (event) => handler(event.payload));
}
