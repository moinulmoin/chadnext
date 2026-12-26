// @ts-nocheck
import * as __fd_glob_5 from "../content/docs/theme.mdx?collection=docs"
import * as __fd_glob_4 from "../content/docs/sigma.mdx?collection=docs"
import * as __fd_glob_3 from "../content/docs/index.mdx?collection=docs"
import * as __fd_glob_2 from "../content/docs/files.mdx?collection=docs"
import * as __fd_glob_1 from "../content/docs/connectors.mdx?collection=docs"
import * as __fd_glob_0 from "../content/docs/agents.mdx?collection=docs"
import { server } from 'fumadocs-mdx/runtime/server';
import type * as Config from '../source.config';

const create = server<typeof Config, import("fumadocs-mdx/runtime/types").InternalTypeConfig & {
  DocData: {
  }
}>({"doc":{"passthroughs":["extractedReferences"]}});

export const docs = await create.docs("docs", "content/docs", {}, {"agents.mdx": __fd_glob_0, "connectors.mdx": __fd_glob_1, "files.mdx": __fd_glob_2, "index.mdx": __fd_glob_3, "sigma.mdx": __fd_glob_4, "theme.mdx": __fd_glob_5, });