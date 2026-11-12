import { useEffect, useRef } from 'react';
import { MergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { json } from '@codemirror/lang-json';

export default function DiffView({ before, after }: { before: string; after: string }) {
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const extensions = [json(), lineNumbers(), EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping];
    const view = new MergeView({ parent: target.current!, a: { doc: before, extensions }, b: { doc: after, extensions }, highlightChanges: true, gutter: true, collapseUnchanged: { margin: 3, minSize: 6 } });
    return () => view.destroy();
  }, [before, after]);
  return <div className="diff-view"><div className="diff-labels"><span>线上</span><span>待发布</span></div><div ref={target} /></div>;
}
