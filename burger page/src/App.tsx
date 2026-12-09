import { Component, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowUpRight, Check, Expand, Hand, Pause, Pencil, Play, RotateCcw } from 'lucide-react'
import ModelViewer from './components/ModelViewer'
import { BURGER_INGREDIENTS, DEFAULT_QUANTITIES, prepareBurgerEditor, updateBurgerEditor } from './components/burger-editor.mjs'

class ViewerError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? <div className="viewer-message" role="alert"><strong>Não foi possível abrir o modelo.</strong><span>Verifique sua conexão e o suporte a WebGL do navegador.</span><button onClick={() => window.location.reload()}>Tentar novamente</button></div> : this.props.children
  }
}

export default function App() {
  const [rotating, setRotating] = useState(true)
  const [editing, setEditing] = useState(false)
  const [quantities, setQuantities] = useState({ ...DEFAULT_QUANTITIES })
  const [arrangement, setArrangement] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [version, setVersion] = useState(0)
  const [fullscreenError, setFullscreenError] = useState('')
  const stage = useRef<HTMLDivElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const originalQuantities = arrangement === 0 && BURGER_INGREDIENTS.every(item => quantities[item.id] === DEFAULT_QUANTITIES[item.id])
  const units: Record<string, string> = { meat: 'hambúrgueres', cheese: 'fatias', lettuce: 'folhas', bacon: 'fatias', tomato: 'rodelas' }

  function changeQuantity(id: string, value: number) {
    if (Number.isSafeInteger(value) && value >= 0 && value !== quantities[id]) {
      setQuantities(current => ({ ...current, [id]: value }))
      setArrangement(current => current + 1)
    }
  }

  function finishEditing() {
    setEditing(false)
    editButton.current?.focus()
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await stage.current?.requestFullscreen()
      setFullscreenError('')
    } catch { setFullscreenError('Tela cheia indisponível neste navegador.') }
  }

  return (
    <div className="page">
      <header className="header">
        <a className="brand" href="./" aria-label="Burger Studio, início"><span className="brand-icon" aria-hidden="true"><i /><i /><i /></span>burger<span className="brand-light">studio</span><span className="brand-dot">®</span></a>
        <span className="header-note">UM CLÁSSICO. TODOS OS ÂNGULOS.</span>
        <a className="explore-link" href="#viewer">Explore em 3D <ArrowUpRight size={16} /></a>
      </header>
      <main>
        <div className="intro"><span className="eyebrow"><span /> FEITO PARA DAR ÁGUA NA BOCA</span><h1>O original, em cada detalhe.</h1><p>Gire, aproxime e descubra o hambúrguer em 3D.</p></div>
        <div className={`stage${editing ? ' is-editing' : ''}`} id="viewer" ref={stage}>
          <span className="backdrop-word" aria-hidden="true">BURGER</span>
          <span className="stage-tag"><span /> EXPERIÊNCIA 3D</span>
          <div className="stage-actions"><button ref={editButton} className="edit-button" disabled={!loaded} aria-expanded={editing} aria-controls={editing ? 'burger-editor' : undefined} onClick={() => editing ? finishEditing() : setEditing(true)}>{editing ? <Check size={16} /> : <Pencil size={16} />}{editing ? 'Concluir' : 'Editar'}</button></div>
          <div className="model" role="group" aria-label="Modelo original do hambúrguer em 3D. Arraste para girar, use Ctrl e a rolagem para aproximar e dê dois cliques para reiniciar.">
            <ViewerError>
              <ModelViewer key={version} url={`${import.meta.env.BASE_URL}models/burger-original.glb`} prepareScene={prepareBurgerEditor} updateScene={updateBurgerEditor} sceneState={{ editing, quantities, arrangement }} width="100%" height="100%" autoRotate={rotating && !editing} autoRotateSpeed={0.22} fit={0.95} tilt={8} startAngle={-20} float={0} hoverTilt={editing ? 0 : 0.035} shadowOpacity={0.25} onModelLoaded={() => setLoaded(true)} />
              {!loaded && <div className="loading" role="status"><span className="spinner" />Carregando o modelo original…</div>}
            </ViewerError>
          </div>
          {editing && <section className="editor-panel" id="burger-editor" aria-label="Editar ingredientes">
            <span className="eyebrow">DO SEU JEITO</span>
            <h2>Escolha suas camadas.</h2>
            <p>Escolha a quantidade. Use zero para retirar.</p>
            <fieldset><legend className="visually-hidden">Quantidades dos ingredientes</legend>{BURGER_INGREDIENTS.map(item => <div className="ingredient-option" key={item.id}>
              <label htmlFor={`quantity-${item.id}`}><strong>{item.label}</strong><small>{units[item.id]}</small></label>
              <div className="quantity-control">
                <button aria-label={`Diminuir ${item.label}`} disabled={quantities[item.id] === 0} onClick={() => changeQuantity(item.id, quantities[item.id] - 1)}>−</button>
                <input id={`quantity-${item.id}`} aria-label={`Quantidade de ${item.label}`} type="number" min="0" step="1" value={quantities[item.id]} onChange={event => changeQuantity(item.id, Number(event.target.value))} />
                <button aria-label={`Aumentar ${item.label}`} onClick={() => changeQuantity(item.id, quantities[item.id] + 1)}>+</button>
              </div>
            </div>)}</fieldset>
            <p className="editor-status" aria-live="polite">{Object.values(quantities).reduce((sum, value) => sum + value, 0)} peças · pães incluídos</p>
            <div className="editor-footer"><button disabled={originalQuantities} onClick={() => { setQuantities({ ...DEFAULT_QUANTITIES }); setArrangement(0) }}>Restaurar original</button><button className="edit-button" onClick={finishEditing}><Check size={15} /> Montar burger</button></div>
          </section>}
          <div className="detail-note"><span className="note-line" /><span>Camadas de sabor.<br /><strong>Detalhes de verdade.</strong></span></div>
          <div className="stage-bottom"><span className="drag-hint"><Hand size={16} /> Arraste para explorar</span><span className="view-label">360° DE PURO APETITE</span></div>
        </div>
        <div className="toolbar">
          <div className="control-group"><button disabled={editing} aria-pressed={rotating && !editing} onClick={() => setRotating(!rotating)}>{rotating && !editing ? <Pause size={15} /> : <Play size={15} />}{editing ? 'Rotação pausada na edição' : rotating ? 'Pausar rotação' : 'Retomar rotação'}</button><span className="divider" /><button onClick={() => { setLoaded(false); setVersion(version + 1) }}><RotateCcw size={15} /> Reiniciar vista</button></div>
          <span className="zoom-hint">Ctrl + rolagem para aproximar <span>·</span> No celular, use dois dedos</span>
          <button className="fullscreen" onClick={toggleFullscreen}><Expand size={15} /> Tela cheia</button>
        </div>
        {fullscreenError && <p className="fullscreen-error" role="status">{fullscreenError}</p>}
      </main>
      <footer><span>APRECIE CADA CAMADA.</span><span>Um hambúrguer. Infinitas perspectivas.<span className="footer-star" aria-hidden="true">✳</span></span></footer>
    </div>
  )
}
