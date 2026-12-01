import { lazy, Suspense, useContext, useMemo, type ReactNode } from 'react'
import { HandoffContext, useHandoff } from '../lib/handoff'
import { ProjectContext } from '../lib/useProject'

const Compare = lazy(() => import('./CompareTool').then((module) => ({ default: module.CompareTool })))
export function PdfComparisonPanel({ active }: { active: boolean }) {
  return <Suspense fallback={<p role="status">Loading PDF comparison…</p>}><Compare active={active} /></Suspense>
}

// The corresponding native tab owns incoming files and saved-project restores.
// Catalog panels can still send results and save a project for later.
const registerNative = () => () => {}
export function PdfCatalogHost({ children }: { children: ReactNode }) {
  const outer = useHandoff()
  const projects = useContext(ProjectContext)
  const handoff = useMemo(() => outer && { ...outer, delivery: null }, [outer])
  const manager = useMemo(() => projects && { ...projects, register: registerNative }, [projects])
  return <ProjectContext.Provider value={manager}><HandoffContext.Provider value={handoff}>{children}</HandoffContext.Provider></ProjectContext.Provider>
}
