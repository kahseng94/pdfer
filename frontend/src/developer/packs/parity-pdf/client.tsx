import type { ClientPack } from '../../types'
import { PdfCatalogHost, PdfComparisonPanel } from '../../../components/PdfCatalogHost'
import { HtmlPrintTool } from '../../../components/HtmlPrintTool'
import { InspectionTool } from '../../../components/InspectionTool'
import { OrganizeTool } from '../../../components/OrganizeTool'
import { PasswordTool } from '../../../components/PasswordTool'
import { PdfImagesTool } from '../../../components/PdfImagesTool'
import { PdfRegionTool } from '../../../components/PdfRegionTool'
import { PdfStudio } from '../../../components/PdfStudio'
import { RedactTool } from '../../../components/RedactTool'
import { SignatureTool } from '../../../components/SignatureTool'
import { SplitTool } from '../../../components/SplitTool'
import { TextTool } from '../../../components/TextTool'

const inspector = ({ active }: { active: boolean }) => <InspectionTool active={active} tool="inspect" />

const workspaces: NonNullable<ClientPack['panels']> = {
  'text-to-pdf': ({ active }) => <HtmlPrintTool active={active} literal />,
  'pdf-studio': PdfStudio,
  'pdf-editor': PdfStudio,
  'pdf-annotate': ({ active }) => <PdfStudio active={active} initialMode="markup" />,
  'pdf-viewer': TextTool,
  'pdf-split': SplitTool,
  'pdf-extract-odd-even': ({ active }) => <SplitTool active={active} initialMode="extract" />,
  'pdf-reverse': OrganizeTool,
  'pdf-delete-blank': OrganizeTool,
  'pdf-resize': ({ active }) => <OrganizeTool active={active} resize />,
  'pdf-crop': ({ active }) => <OrganizeTool active={active} crop />,
  'pdf-sign': SignatureTool,
  'pdf-to-images': PdfImagesTool,
  'pdf-to-webp': ({ active }) => <PdfImagesTool active={active} initialFormat="webp" />,
  'pdf-screenshot': ({ active }) => <PdfRegionTool active={active} capture />,
  'pdf-compare': PdfComparisonPanel,
  'pdf-redact': RedactTool,
  'pdf-page-dimensions': inspector,
  'pdf-structure': inspector,
  'pdf-change-password': ({ active }) => <PasswordTool active={active} initialMode="restrict" />,
}

export const panels: ClientPack['panels'] = Object.fromEntries(Object.entries(workspaces).map(([key, Panel]) => [key,
  ({ active }: { active: boolean }) => <PdfCatalogHost><Panel active={active} /></PdfCatalogHost>,
]))
