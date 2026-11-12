import CodeMirror from '@uiw/react-codemirror';
import { json } from '@codemirror/lang-json';
import { EditorView } from '@codemirror/view';

const extensions = [json(), EditorView.lineWrapping];
export default function SourceEditor({ text, onChange, readOnly = false }: { text: string; onChange: (text: string) => void; readOnly?: boolean }) {
  return <CodeMirror value={text} extensions={extensions} onChange={onChange} readOnly={readOnly} minHeight="420px" aria-label="页面 JSON 源码" basicSetup={{ foldGutter: true, highlightActiveLine: false }} />;
}
