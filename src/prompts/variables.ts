/**
 * Pure TypeScript `{{placeholder}}` parser & interpolator for prompt snippets.
 * Supports:
 *   - `{{topic}}`
 *   - `{{ topic }}`
 *   - `{{tone=concise}}` (default value after `=`)
 */

export interface PromptVariable {
  name: string;
  defaultValue: string;
}

const VAR_RE = /\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*=\s*([^}]*))?\s*\}\}/g;

/** Extract unique placeholder variables in order of first appearance. */
export function parsePromptVariables(template: string): PromptVariable[] {
  if (!template) return [];
  const seen = new Set<string>();
  const vars: PromptVariable[] = [];

  VAR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = VAR_RE.exec(template)) !== null) {
    const name = match[1].trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    vars.push({
      name,
      defaultValue: match[2] !== undefined ? match[2].trim() : '',
    });
  }

  return vars;
}

/** Replace `{{var}}` and `{{var=default}}` tokens with provided values. */
export function interpolatePrompt(template: string, values: Record<string, string>): string {
  if (!template) return '';
  return template.replace(VAR_RE, (_full, rawName: string, rawDefault?: string) => {
    const name = rawName.trim();
    const fallback = rawDefault !== undefined ? rawDefault.trim() : '';
    const provided = values[name];
    if (provided !== undefined && provided.length > 0) return provided;
    return fallback;
  });
}
