import MarkdownIt from 'markdown-it';
import { CopyCodeButtons } from './copy-code-buttons';

const markdown = new MarkdownIt({ html: false, linkify: true, typographer: true });
const defaultFence = markdown.renderer.rules.fence!;
markdown.renderer.rules.fence = (tokens, index, options, env, self) => {
  const token = tokens[index];
  const language = token.info.trim().split(/\s+/, 1)[0]?.toLowerCase();
  const rendered = defaultFence(tokens, index, options, env, self);
  if (!['bash', 'sh', 'shell', 'curl'].includes(language ?? '')) return rendered;
  return `<div class="api-code-block"><button type="button" class="api-code-copy" data-copy-code>Copy</button>${rendered}</div>`;
};

export function MarkdownDocument({ source }: { source: string }) {
  const html = markdown.render(source);
  return <CopyCodeButtons><article className="api-markdown" dangerouslySetInnerHTML={{ __html: html }} /></CopyCodeButtons>;
}
