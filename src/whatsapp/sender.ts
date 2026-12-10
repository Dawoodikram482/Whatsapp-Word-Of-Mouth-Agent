/** Sends replies through the Graph API. An interface so tests can capture messages instead. */
export interface MessageSender {
  sendText(to: string, body: string, replyToMessageId?: string): Promise<void>;
}

export class GraphApiSender implements MessageSender {
  constructor(
    private readonly accessToken: string,
    private readonly phoneNumberId: string,
    private readonly apiVersion: string,
  ) {}

  async sendText(to: string, body: string, replyToMessageId?: string): Promise<void> {
    const url = `https://graph.facebook.com/${this.apiVersion}/${this.phoneNumberId}/messages`;
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: { body: body.slice(0, 4096), preview_url: false },
        ...(replyToMessageId ? { context: { message_id: replyToMessageId } } : {}),
      }),
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(`Graph API ${res.status}: ${detail.slice(0, 500)}`);
    }
  }
}
