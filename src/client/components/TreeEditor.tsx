import { useEffect, useRef } from 'react';
import { createJSONEditor, Mode, type JsonEditor, type Content, type OnChangeStatus } from 'vanilla-jsoneditor';
import type { Json } from '../../shared/model.js';
import equal from 'fast-deep-equal';

export default function TreeEditor({ value, onChange }: { value: Json; onChange: (value: Json) => void }) {
  const target = useRef<HTMLDivElement>(null);
  const editor = useRef<JsonEditor | null>(null);
  const current = useRef(value);
  const callback = useRef(onChange);
  callback.current = onChange;
  useEffect(() => {
    editor.current = createJSONEditor({ target: target.current!, props: {
      content: { json: value }, mode: Mode.tree, mainMenuBar: false, navigationBar: false, statusBar: false,
      onChange(content: Content, _previous: Content, status: OnChangeStatus) {
        if ('json' in content && !status.contentErrors) {
          current.current = content.json as Json;
          callback.current(current.current);
        }
      },
    } });
    return () => { void editor.current?.destroy(); editor.current = null; };
  }, []);
  useEffect(() => {
    if (!equal(current.current, value)) { current.current = value; editor.current?.updateProps({ content: { json: value } }); }
  }, [value]);
  return <div className="tree-editor" ref={target} />;
}
