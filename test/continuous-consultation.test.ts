import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { assertNoContactDetails } from '../src/interactions/contact-guard.js';
import { createAskHumanMcpServer } from '../src/mcp/server.js';
import type { AskHumanApi } from '../src/mcp/api-client.js';
import { invitationInputSchema, invitationText } from '../src/whatsapp/invitations.js';

describe('continuous consultation contract', () => {
  it.each(['mail user@example.com', 'phone +55 (11) 98765-4321', 'site https://example.com', 'site sample.example'])('rejects contact details in %s', value => {
    expect(() => assertNoContactDetails(value)).toThrow(/Remove email addresses/);
  });
  it('allows generic technical questions and bounds the invitation summary', () => {
    expect(() => assertNoContactDetails('Compare 3 approaches for a research experiment.')).not.toThrow();
    const terms = {requestId:randomUUID(), expertId:randomUUID(), investigationVersion:1, question:'Compare approaches'};
    expect(invitationInputSchema.safeParse(terms).success).toBe(false);
    expect(invitationInputSchema.safeParse({...terms,summary:'x'.repeat(141)}).success).toBe(false);
    expect(invitationText(randomUUID(),new Date(),'free','en','Compare research methods')).toContain('Compare research methods');
  });
  it('returns a released message from the bounded wait with attribution', async () => {
    const callId=randomUUID(), questionId=randomUUID();
    const answer={callId,status:'answered',billing:'free',expert:{id:randomUUID(),alias:'Synthetic Expert',specialty:'Research',identity:'hidden'},
      originalQuestion:'Which method?',topic:'Research',createdAt:new Date().toISOString(),
      messages:[{id:randomUUID(),author:'expert',billing:'free',content:'Compare both methods',createdAt:new Date().toISOString(),replyTo:{messageId:questionId,content:'Which method?',kind:'initial_question'}}]};
    const getAnswer=vi.fn().mockResolvedValue(answer);
    const api={getAnswer} as unknown as AskHumanApi;
    const server=createAskHumanMcpServer(api);
    const client=new Client({name:'synthetic',version:'1'});
    const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);await client.connect(clientTransport);
    try {
      const result=await client.callTool({name:'wait_for_answer',arguments:{callId,timeoutSeconds:1}});
      expect(result.structuredContent).toMatchObject({messages:[{replyTo:{messageId:questionId}}]});
      expect(getAnswer).toHaveBeenCalledOnce();
    } finally { await client.close();await server.close(); }
  });
  it('bounds a wait even when the backend does not resolve', async () => {
    const callId=randomUUID();
    const api={getAnswer:vi.fn().mockImplementation(()=>new Promise(()=>{}))} as unknown as AskHumanApi;
    const server=createAskHumanMcpServer(api);const client=new Client({name:'synthetic',version:'1'});
    const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);await client.connect(clientTransport);
    try {
      const result=await client.callTool({name:'wait_for_answer',arguments:{callId,timeoutSeconds:1}});
      expect(result.structuredContent).toMatchObject({callId,timedOut:true});
      expect(JSON.stringify(result.content)).toContain('history');
    } finally { await client.close();await server.close(); }
  });
  it('routes callId through ask_expert and removes the old tool and round quota', async () => {
    const callId = randomUUID();
    const follow = vi.fn().mockResolvedValue({messageId:randomUUID(),status:'open',billing:'free'});
    const interaction=vi.fn();
    const api = {sendFollowup:follow,interaction} as unknown as AskHumanApi;
    const server = createAskHumanMcpServer(api);
    const client = new Client({name:'synthetic',version:'1'});
    const [clientTransport,serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const tools = (await client.listTools()).tools;
      expect(tools.map(t=>t.name)).not.toContain('send_followup');
      expect(tools.map(t=>t.name)).toContain('wait_for_answer');
      expect(JSON.stringify(tools.find(t=>t.name==='create_investigation')?.inputSchema)).not.toContain('maxRounds');
      const invalid = await client.callTool({name:'create_investigation',arguments:{requestId:randomUUID(),objective:'Compare methods',deliverable:'Summary',plan:['Compare'],completionCriteria:['A recommendation'],maxRounds:2}});
      expect(invalid.isError).toBe(true);
      expect(interaction).not.toHaveBeenCalled();
      const answer = await client.callTool({name:'ask_expert',arguments:{callId,question:'What should we check next?'}});
      expect(answer.isError).not.toBe(true);
      expect(follow).toHaveBeenCalledOnce();
      expect(follow.mock.calls[0]?.slice(0,2)).toEqual([callId,'What should we check next?']);
    } finally { await client.close(); await server.close(); }
  });
});
