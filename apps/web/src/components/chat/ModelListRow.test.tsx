import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { renderToStaticMarkup as renderToHtml } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { GTProvider, initializeGT } from "gt-react";
import type { ReactNode } from "react";

import { Combobox } from "../ui/combobox";
import { ModelListRow } from "./ModelListRow";

initializeGT({ defaultLocale: "en", locales: ["en"] });

function renderToStaticMarkup(node: ReactNode) {
  return renderToHtml(
    <GTProvider locale="en" translations={{}}>
      {node}
    </GTProvider>,
  );
}

function renderModelRow(subProvider: string) {
  return renderToStaticMarkup(
    <Combobox value="" onValueChange={() => {}}>
      <ModelListRow
        index={0}
        slug="gpt-6-luna"
        name="GPT-6 Luna"
        subProvider={subProvider}
        showSubProvider
        instanceId={ProviderInstanceId.make("gapcode")}
        driverKind={ProviderDriverKind.make("gapcode")}
        providerDisplayName="Gapcode"
        isFavorite={false}
        isSelected={false}
        showInstanceBadge={false}
        onToggleFavorite={() => {}}
      />
    </Combobox>,
  );
}

describe("ModelListRow", () => {
  it("does not repeat the provider name as its own sub-provider", () => {
    const markup = renderModelRow("GapCode");

    expect(markup.match(/gapcode/giu)).toHaveLength(1);
  });

  it("names the provider accessibly and keeps a distinct sub-provider as the secondary label", () => {
    const markup = renderModelRow("OpenRouter");

    expect(markup).toContain(", Gapcode");
    expect(markup).toContain(">OpenRouter</div>");
    expect(markup).not.toContain("Gapcode · OpenRouter");
  });
});
