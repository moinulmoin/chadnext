// @ts-nocheck
import { browser } from 'fumadocs-mdx/runtime/browser';
import type * as Config from '../source.config';

const create = browser<typeof Config, import("fumadocs-mdx/runtime/types").InternalTypeConfig & {
  DocData: {
  }
}>();
const browserCollections = {
  docs: create.doc("docs", {"agents.mdx": () => import("../content/docs/agents.mdx?collection=docs"), "connectors.mdx": () => import("../content/docs/connectors.mdx?collection=docs"), "files.mdx": () => import("../content/docs/files.mdx?collection=docs"), "index.mdx": () => import("../content/docs/index.mdx?collection=docs"), "sigma.mdx": () => import("../content/docs/sigma.mdx?collection=docs"), "theme.mdx": () => import("../content/docs/theme.mdx?collection=docs"), }),
};
export default browserCollections;