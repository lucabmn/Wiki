/** Components available in every docs MDX file without an import. */
import Callout from "./Callout.astro";
import Steps from "./Steps.astro";
import Tabs from "./Tabs.astro";
import Tab from "./Tab.astro";
import CodeTabs from "./CodeTabs.astro";
import CodeBlock from "./CodeBlock.astro";
import EnvTable from "./EnvTable.astro";
import Figure from "./Figure.astro";
import Shot from "./Shot.astro";
import Kbd from "./Kbd.astro";
import LinkCard from "./LinkCard.astro";
import SearchPipelineDiagram from "./SearchPipelineDiagram.astro";
import McpFlowDiagram from "./McpFlowDiagram.astro";
import DeploymentDiagram from "./DeploymentDiagram.astro";
import ConceptsDiagram from "./ConceptsDiagram.astro";
import SequenceDiagram from "./SequenceDiagram.astro";
import OAuthConnectDiagram from "./OAuthConnectDiagram.astro";
import SsoSignInDiagram from "./SsoSignInDiagram.astro";
import AccessDiagram from "./AccessDiagram.astro";
import AiGateDiagram from "./AiGateDiagram.astro";
import EmbeddingFlowDiagram from "./EmbeddingFlowDiagram.astro";
import TrustBoundaryDiagram from "./TrustBoundaryDiagram.astro";
import VersionTimelineDiagram from "./VersionTimelineDiagram.astro";
import BackupRestoreDiagram from "./BackupRestoreDiagram.astro";

export const mdxComponents = {
  pre: CodeBlock,
  Callout,
  Steps,
  Tabs,
  Tab,
  CodeTabs,
  EnvTable,
  Figure,
  Shot,
  Kbd,
  LinkCard,
  SearchPipelineDiagram,
  McpFlowDiagram,
  DeploymentDiagram,
  ConceptsDiagram,
  SequenceDiagram,
  OAuthConnectDiagram,
  SsoSignInDiagram,
  AccessDiagram,
  AiGateDiagram,
  EmbeddingFlowDiagram,
  TrustBoundaryDiagram,
  VersionTimelineDiagram,
  BackupRestoreDiagram,
};
