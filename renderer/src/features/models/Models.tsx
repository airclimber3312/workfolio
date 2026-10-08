import { useEffect, useState } from 'react';
import { Database, RefreshCw, Trash2 } from 'lucide-react';
import type { ModelInfo } from '../../../../shared/schema';
import type { DesktopState } from '../../hooks/useDesktop';
import { Card, bytes } from '../../components/Controls';
export function Models({state}: {state: DesktopState}) {
  const [models,setModels] = useState<ModelInfo[]>([]);
  const [loading,setLoading] = useState(false);
  const refresh=async () => {setLoading(true);await state.run(async () => setModels(await window.desktop.models()));setLoading(false);};
  useEffect(() => {void refresh();},[]);
  return <Card title="Model library" description="Models download on first use. Large models are never bundled with the installer." actions={<button disabled={loading} onClick={() => void refresh()}><RefreshCw size={16}/>{loading ? 'Checking…' : 'Refresh'}</button>}><div className="models-grid">{models.map(model => <article className="model-card" key={model.name}><Database size={22} className="accent"/><div className="model-title"><h3>{model.name}</h3><span className={`badge ${model.cached ? 'state-completed' : ''}`}>{model.cached ? 'Cached' : 'Downloads on use'}</span></div><p>{model.cached ? bytes(model.size) : `Approx. ${model.approximateSize}`}</p><small className="path-text" title={model.path}>{model.path}</small>{model.lastUsed && <small>Cache modified {new Date(model.lastUsed).toLocaleDateString()}</small>}<button disabled={!model.cached} onClick={() => void state.run(async () => {if(await window.desktop.deleteModel(model.name)) await refresh();})}><Trash2 size={14}/>Clear cached model</button></article>)}</div>{!models.length && !loading && <p className="muted">Refresh to inspect the backend model cache.</p>}</Card>;
}
