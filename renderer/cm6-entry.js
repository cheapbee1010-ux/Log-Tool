import { EditorState, EditorSelection, Compartment, StateField, StateEffect, RangeSetBuilder } from '@codemirror/state';
import {
  EditorView, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  drawSelection, keymap, Decoration
} from '@codemirror/view';
import { search, searchKeymap, openSearchPanel, highlightSelectionMatches } from '@codemirror/search';

const baseTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '12.5px',
    color: '#1c1c1e',
    background: 'transparent',
    fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, "Cascadia Code", monospace'
  },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: '1.55',
    background: 'rgba(255,255,255,0.55)'
  },
  '.cm-content': { padding: '12px 0' },
  '.cm-gutters': {
    background: 'rgba(255,255,255,0.45)',
    borderRight: '1px solid rgba(0,0,0,0.05)',
    color: '#b0b0b6'
  },
  '.cm-activeLine': { background: 'rgba(47,123,255,0.06)' },
  '.cm-activeLineGutter': { background: 'rgba(47,123,255,0.10)', color: '#2f7bff' },
  '.cm-selectionBackground, ::selection': { background: 'rgba(47,123,255,0.22) !important' },
  '.cm-searchMatch': { background: 'rgba(255,214,10,0.45)', borderRadius: '2px' },
  '.cm-searchMatch.cm-searchMatch-selected': { background: 'rgba(255,159,10,0.6)' },
  '.cm-jump-flash': {
    background: 'rgba(47,123,255,0.35)',
    borderRadius: '3px',
    boxShadow: '0 0 0 1px rgba(47,123,255,0.6)'
  },
  '.cm-panels': { background: 'rgba(255,255,255,0.92)', color: '#1c1c1e', backdropFilter: 'blur(20px)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid rgba(0,0,0,0.08)' },
  '.cm-textfield': {
    background: '#fff',
    border: '1px solid rgba(0,0,0,0.12)',
    borderRadius: '8px',
    padding: '4px 8px',
    fontSize: '12.5px',
    outline: 'none'
  },
  '.cm-button': {
    background: '#fff',
    border: '1px solid rgba(0,0,0,0.1)',
    borderRadius: '8px',
    padding: '3px 10px',
    color: '#1c1c1e'
  }
}, { dark: false });

// 临时高亮（点击搜索结果跳转时使用）
const setJumpHighlight = StateEffect.define();
const clearJumpHighlight = StateEffect.define();
const jumpMark = Decoration.mark({ class: 'cm-jump-flash' });

const jumpHighlightField = StateField.define({
  create() { return Decoration.none; },
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const ef of tr.effects) {
      if (ef.is(setJumpHighlight)) {
        const { from, to } = ef.value;
        deco = Decoration.set([jumpMark.range(from, to)]);
      } else if (ef.is(clearJumpHighlight)) {
        deco = Decoration.none;
      }
    }
    return deco;
  },
  provide: f => EditorView.decorations.from(f)
});

export function createLogViewer(parent) {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: '',
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.lineWrapping,
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        highlightSelectionMatches(),
        search({ top: false }),
        keymap.of(searchKeymap),
        jumpHighlightField,
        baseTheme
      ]
    })
  });

  return {
    view,
    setContent(text) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text }
      });
      view.dispatch({ selection: { anchor: 0 }, scrollIntoView: true });
    },
    clear() {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '' } });
    },
    openSearch() { openSearchPanel(view); },
    /**
     * 跳转到指定行 / 行内字段
     * @param {number} lineNo  1-based 行号
     * @param {number} matchStart 行内字符偏移（0-based），可选
     * @param {number} matchEnd   可选
     */
    jumpTo(lineNo, matchStart, matchEnd) {
      const doc = view.state.doc;
      const total = doc.lines;
      if (lineNo < 1 || lineNo > total) return;
      const lineInfo = doc.line(lineNo);
      let from = lineInfo.from;
      let to = lineInfo.from;
      if (typeof matchStart === 'number' && typeof matchEnd === 'number'
          && matchEnd > matchStart) {
        from = lineInfo.from + Math.min(matchStart, lineInfo.length);
        to   = lineInfo.from + Math.min(matchEnd, lineInfo.length);
      } else {
        to = lineInfo.to;
      }
      view.dispatch({
        selection: EditorSelection.range(from, to),
        effects: [
          EditorView.scrollIntoView(from, { y: 'center' }),
          setJumpHighlight.of({ from, to })
        ]
      });
      view.focus();
      // 1.6s 后清除蓝色闪光
      setTimeout(() => {
        try { view.dispatch({ effects: clearJumpHighlight.of(null) }); } catch {}
      }, 1600);
    },
    destroy() { view.destroy(); }
  };
}

window.CM6 = { createLogViewer };
