/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/components/pagination.tsx */
import { Text, View, type ViewStyle } from "nsh";
import { useTranslation } from "../hooks/use-translation";
import { Button, colors } from "./primitives";

export interface PaginationProps {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
  style?: ViewStyle;
}

function range(start: number, end: number): number[] {
  return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index);
}

function pages(page: number, pageCount: number): (number | "gap")[] {
  if (pageCount <= 7) return range(1, pageCount);
  if (page <= 4) return [...range(1, 5), "gap", pageCount];
  if (page >= pageCount - 3) return [1, "gap", ...range(pageCount - 4, pageCount)];
  return [1, "gap", page - 1, page, page + 1, "gap", pageCount];
}

export function Pagination(props: PaginationProps) {
  const { t } = useTranslation();
  const go = (next: number) => {
    if (next >= 1 && next <= props.pageCount && next !== props.page) props.onChange(next);
  };
  return (
    <If when={props.pageCount > 1}>
      <View style={[{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 4 }, props.style ?? null]}>
        <Button size="small" variant="ghost" disabled={props.page <= 1} label={t("paginationPrevious")} onPress={() => go(props.page - 1)} />
        <Each of={pages(props.page, props.pageCount)} key={(item, i) => `${item}:${i}`}>
          {item => (
            <If when={item() !== "gap"} else={<Text style={{ paddingHorizontal: 4, fontSize: 12, color: colors.faint }}>…</Text>}>
              <Button
                size="small"
                variant={item() === props.page ? "secondary" : "ghost"}
                label={String(item())}
                accessibilityLabel={t("paginationPage", { page: item() as number })}
                onPress={() => go(item() as number)}
              />
            </If>
          )}
        </Each>
        <Button size="small" variant="ghost" disabled={props.page >= props.pageCount} label={t("paginationNext")} onPress={() => go(props.page + 1)} />
      </View>
    </If>
  );
}
