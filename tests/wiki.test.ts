import { describe, expect, it, vi } from 'vitest';
import { WikiClient } from '../src/server/wiki.js';
import { DemoWiki } from '../src/server/demo.js';
import { parseJson } from '../src/shared/json.js';

function harness(options: { race?: boolean; loseResponse?: boolean; badToken?: boolean; loggedOut?: boolean } = {}) {
  const page = new DemoWiki().pages.items;
  const edited = vi.fn();
  let tokenCalls = 0;
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const params = init?.method === 'POST' ? new URLSearchParams(String(init.body)) : url.searchParams;
    const respond = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    if (params.get('meta') === 'userinfo') return respond({ query: { userinfo: options.loggedOut ? { id: 0, anon: true, rights: [] } : { id: 1, name: 'User', rights: ['edit'] } } });
    if (params.get('meta') === 'tokens') { tokenCalls++; return respond({ query: { tokens: { csrftoken: `token-${tokenCalls}` } } }); }
    if (params.get('action') === 'edit') {
      edited(params);
      if (options.race) return respond({ error: { code: 'editconflict', info: 'secret parameter dump' } });
      if (options.badToken && edited.mock.calls.length === 1) return respond({ error: { code: 'badtoken' } });
      page.text = params.get('text')!; page.revid++;
      if (options.loseResponse) throw new Error('network lost');
      return respond({ edit: { result: 'Success', newrevid: page.revid } });
    }
    return respond({ curtimestamp: page.fetchedAt, query: { pages: [{ title: page.title, pageid: page.pageid, contentmodel: 'json', actions: { edit: true }, revisions: [{ revid: page.revid, timestamp: page.timestamp, slots: { main: { content: page.text } } }] }] } });
  }) as unknown as typeof fetch;
  const wiki = new WikiClient(fetcher);
  const text = JSON.stringify({ ...parseJson(page.text), extra: 'edited' });
  const input = { id: page.id, owner: 'User', expectedRevid: page.revid, expectedPageid: page.pageid, starttimestamp: page.fetchedAt, text, summary: '' };
  return { wiki, input, edited, page };
}

describe('MediaWiki publish protocol', () => {
  it('uses strict revision protection, nocreate and explicit user assertions', async () => {
    const { wiki, input, edited } = harness();
    const saved = await wiki.publish(input);
    expect(saved.revid).toBe(input.expectedRevid + 1);
    const params = edited.mock.calls[0][0] as URLSearchParams;
    expect(params.get('baserevid')).toBe(String(input.expectedRevid));
    expect(params.has('basetimestamp')).toBe(false);
    expect(params.get('assertuser')).toBe('User');
    expect(params.get('nocreate')).toBe('1');
    expect(params.get('starttimestamp')).toBe(input.starttimestamp);
  });
  it('blocks mismatches before issuing a write', async () => {
    const { wiki, input, edited } = harness();
    await expect(wiki.publish({ ...input, expectedRevid: input.expectedRevid - 1 })).rejects.toMatchObject({ code: 'editconflict' });
    expect(edited).not.toHaveBeenCalled();
  });
  it('does not retry racing writes or expose arbitrary upstream diagnostics', async () => {
    const { wiki, input, edited } = harness({ race: true });
    await expect(wiki.publish(input)).rejects.toMatchObject({ code: 'editconflict' });
    expect(edited).toHaveBeenCalledTimes(1);
    await expect(wiki.publish(input)).rejects.not.toThrow('secret parameter dump');
  });
  it('retries only an explicitly rejected bad token, once', async () => {
    const { wiki, input, edited } = harness({ badToken: true });
    await wiki.publish(input); expect(edited).toHaveBeenCalledTimes(2);
  });
  it('verifies a lost successful response without duplicate publication', async () => {
    const { wiki, input, edited } = harness({ loseResponse: true });
    expect((await wiki.publish(input)).text).toBe(input.text);
    expect(edited).toHaveBeenCalledTimes(1);
  });
  it('never silently falls back to anonymous editing', async () => {
    const { wiki, input, edited } = harness({ loggedOut: true });
    await expect(wiki.publish(input)).rejects.toMatchObject({ code: 'assertuserfailed' });
    expect(edited).not.toHaveBeenCalled();
  });
});
