import { Connectors } from "@/components/connectors/connectors";

export default async function ConnectorsPage({
  searchParams,
}: {
  searchParams: Promise<{ expired?: string }>;
}) {
  return <Connectors expired={(await searchParams).expired !== undefined} />;
}
