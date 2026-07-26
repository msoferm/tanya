import { useState, useEffect, useRef } from 'react';
import { usefulAPI, downloadBlob, errMsg } from '../api';
import { useToast } from '../components/Toast.jsx';

const MAX_MB = 8;

/** גודל קובץ קריא */
function fmtSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const fmtDate = (d) => d ? new Date(d).toLocaleDateString('he-IL') : '';
const fmtDateTime = (d) => d ? new Date(d).toLocaleString('he-IL', {
  day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
}) : '';

export default function Useful() {
  const toast = useToast();
  const [tab, setTab] = useState('files');

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">שימושי</div>
          <div className="page-subtitle">קבצים, לינקים ופתקים לשימוש הצוות</div>
        </div>
      </div>

      <div className="useful-tabs">
        <button className={`useful-tab ${tab === 'files' ? 'active' : ''}`} onClick={() => setTab('files')}>📄 קבצים וסילבוס</button>
        <button className={`useful-tab ${tab === 'links' ? 'active' : ''}`} onClick={() => setTab('links')}>🔗 לינקים שימושיים</button>
        <button className={`useful-tab ${tab === 'notes' ? 'active' : ''}`} onClick={() => setTab('notes')}>📝 פתקים ותזכורות</button>
      </div>

      {tab === 'files' && <FilesSection toast={toast} />}
      {tab === 'links' && <LinksSection toast={toast} />}
      {tab === 'notes' && <NotesSection toast={toast} />}
    </div>
  );
}

// ==================== קבצים ====================
function FilesSection({ toast }) {
  const [files, setFiles] = useState([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const load = () => usefulAPI.listFiles().then((r) => setFiles(r.data)).catch((e) => toast.error(errMsg(e)));
  useEffect(() => { load(); }, []);

  const onUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) {
      toast.error(`הקובץ גדול מדי (מקסימום ${MAX_MB}MB)`);
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    setBusy(true);
    try {
      const content_base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await usefulAPI.uploadFile({
        title: title.trim() || null,
        filename: file.name,
        mime_type: file.type || 'application/octet-stream',
        content_base64,
      });
      toast.success('הקובץ הועלה');
      setTitle('');
      if (fileRef.current) fileRef.current.value = '';
      load();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const download = async (f) => {
    try {
      const r = await usefulAPI.downloadFile(f.id);
      downloadBlob(r.data, f.filename);
    } catch (err) { toast.error(errMsg(err)); }
  };

  const remove = async (f) => {
    if (!window.confirm(`למחוק את "${f.title || f.filename}"?`)) return;
    try { await usefulAPI.removeFile(f.id); toast.success('נמחק'); load(); }
    catch (err) { toast.error(errMsg(err)); }
  };

  return (
    <div className="card">
      <div className="card-title">העלאת קובץ חדש</div>
      <div className="form-row" style={{ alignItems: 'end' }}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>כותרת (אופציונלי)</label>
          <input className="input" value={title} placeholder="לדוגמה: סילבוס קורס יסודות התניא"
            onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>בחר קובץ (עד {MAX_MB}MB)</label>
          <input className="input" type="file" ref={fileRef} disabled={busy} onChange={onUpload} />
        </div>
      </div>
      {busy && <p className="hint" style={{ marginTop: 8 }}>מעלה קובץ...</p>}

      <div className="divider" />
      {files.length === 0 ? (
        <p className="hint">עדיין לא הועלו קבצים.</p>
      ) : (
        <ul className="useful-list">
          {files.map((f) => (
            <li key={f.id} className="useful-item">
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600 }}>{f.title || f.filename}</div>
                <div className="hint" dir="ltr" style={{ textAlign: 'right' }}>
                  {f.filename} · {fmtSize(f.size_bytes)} · {fmtDate(f.created_at)}
                  {f.created_by_name ? ` · ${f.created_by_name}` : ''}
                </div>
              </div>
              <button className="btn btn-sm btn-dark" onClick={() => download(f)}>⬇ הורדה</button>
              <button className="btn btn-sm btn-danger" onClick={() => remove(f)}>🗑️</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ==================== לינקים ====================
function LinksSection({ toast }) {
  const [links, setLinks] = useState([]);
  const [draft, setDraft] = useState({ title: '', url: '', note: '' });

  const load = () => usefulAPI.listLinks().then((r) => setLinks(r.data)).catch((e) => toast.error(errMsg(e)));
  useEffect(() => { load(); }, []);

  const add = async () => {
    if (!draft.title.trim() || !draft.url.trim()) return;
    try {
      await usefulAPI.createLink({
        title: draft.title.trim(),
        url: draft.url.trim(),
        note: draft.note.trim() || null,
      });
      toast.success('הלינק נוסף');
      setDraft({ title: '', url: '', note: '' });
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const remove = async (l) => {
    if (!window.confirm(`למחוק את "${l.title}"?`)) return;
    try { await usefulAPI.removeLink(l.id); toast.success('נמחק'); load(); }
    catch (err) { toast.error(errMsg(err)); }
  };

  return (
    <div className="card">
      <div className="card-title">הוספת לינק</div>
      <div className="form-row" style={{ alignItems: 'end' }}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>כותרת</label>
          <input className="input" value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>כתובת (URL)</label>
          <input className="input" dir="ltr" value={draft.url} placeholder="https://..."
            onChange={(e) => setDraft({ ...draft, url: e.target.value })} />
        </div>
      </div>
      <div className="field" style={{ marginTop: 10 }}>
        <label>הערה (אופציונלי)</label>
        <input className="input" value={draft.note}
          onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
      </div>
      <button className="btn btn-primary" onClick={add}
        disabled={!draft.title.trim() || !draft.url.trim()}>+ הוסף לינק</button>

      <div className="divider" />
      {links.length === 0 ? (
        <p className="hint">עדיין לא נוספו לינקים.</p>
      ) : (
        <ul className="useful-list">
          {links.map((l) => (
            <li key={l.id} className="useful-item">
              <div style={{ flex: 1 }}>
                <a href={l.url} target="_blank" rel="noreferrer"
                  style={{ fontWeight: 600, color: 'var(--green)' }}>{l.title} ↗</a>
                <div className="hint" dir="ltr" style={{ textAlign: 'right', wordBreak: 'break-all' }}>{l.url}</div>
                {l.note && <div className="hint">{l.note}</div>}
              </div>
              <button className="btn btn-sm btn-danger" onClick={() => remove(l)}>🗑️</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ==================== פתקים ותזכורות ====================
function NotesSection({ toast }) {
  const [notes, setNotes] = useState([]);
  const [draft, setDraft] = useState({ body: '', remind_at: '' });

  const load = () => usefulAPI.listNotes().then((r) => setNotes(r.data)).catch((e) => toast.error(errMsg(e)));
  useEffect(() => { load(); }, []);

  const add = async () => {
    if (!draft.body.trim()) return;
    try {
      await usefulAPI.createNote({ body: draft.body.trim(), remind_at: draft.remind_at || null });
      toast.success('הפתק נוסף');
      setDraft({ body: '', remind_at: '' });
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const toggleDone = async (n) => {
    try { await usefulAPI.updateNote(n.id, { is_done: !n.is_done }); load(); }
    catch (err) { toast.error(errMsg(err)); }
  };

  const remove = async (n) => {
    if (!window.confirm('למחוק את הפתק?')) return;
    try { await usefulAPI.removeNote(n.id); toast.success('נמחק'); load(); }
    catch (err) { toast.error(errMsg(err)); }
  };

  return (
    <div className="card">
      <div className="card-title">פתק / תזכורת חדשה</div>
      <div className="field">
        <label>תוכן</label>
        <textarea className="textarea" value={draft.body}
          placeholder="לדוגמה: לעדכן את הסילבוס לפני מחזור הבא"
          onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
      </div>
      <div className="row" style={{ alignItems: 'end', gap: 10 }}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>תזכורת (אופציונלי)</label>
          <input className="input" type="datetime-local" style={{ width: 210 }}
            value={draft.remind_at} onChange={(e) => setDraft({ ...draft, remind_at: e.target.value })} />
        </div>
        <button className="btn btn-primary" onClick={add} disabled={!draft.body.trim()}>+ הוסף</button>
      </div>

      <div className="divider" />
      {notes.length === 0 ? (
        <p className="hint">עדיין אין פתקים.</p>
      ) : (
        <ul className="useful-list">
          {notes.map((n) => (
            <li key={n.id} className="useful-item" style={{ opacity: n.is_done ? 0.55 : 1 }}>
              <input type="checkbox" checked={n.is_done} onChange={() => toggleDone(n)}
                style={{ width: 18, height: 18, accentColor: 'var(--green)' }} />
              <div style={{ flex: 1 }}>
                <div style={{ whiteSpace: 'pre-wrap', textDecoration: n.is_done ? 'line-through' : 'none' }}>{n.body}</div>
                <div className="hint">
                  {n.remind_at ? `⏰ ${fmtDateTime(n.remind_at)}` : `נוצר ${fmtDate(n.created_at)}`}
                  {n.created_by_name ? ` · ${n.created_by_name}` : ''}
                </div>
              </div>
              <button className="btn btn-sm btn-danger" onClick={() => remove(n)}>🗑️</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
