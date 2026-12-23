import { Badge } from "@astryxdesign/core/Badge";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { pixel, proportional, Table } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import type { ReactNode } from "react";

import { RESULT_STATUS } from "#/features/runs/result-status";
import type { ResultRow } from "#/features/runs/run-results";
import { formatBytes, formatChange } from "#/lib/format";

export function ResultsTable<T extends ResultRow>({ rows, actions }: { rows: T[]; actions: (row: T) => ReactNode }) {
  return (
    <Table<T>
      data={rows}
      idKey="id"
      density="compact"
      textOverflow="truncate"
      columns={[
        {
          key: "name",
          header: "File",
          width: proportional(3),
          renderCell: (row) => (
            <VStack gap={0.5}>
              <Text type="body" maxLines={1}>
                {row.name}
              </Text>
              {row.detail ? (
                <Text type="supporting" maxLines={2}>
                  {row.detail}
                </Text>
              ) : null}
            </VStack>
          ),
        },
        {
          key: "before",
          header: "Before",
          width: pixel(110),
          align: "end",
          renderCell: (row) => (
            <Text type="body" hasTabularNumbers>
              {row.before === null ? "—" : formatBytes(row.before)}
            </Text>
          ),
        },
        {
          key: "after",
          header: "After",
          width: pixel(110),
          align: "end",
          renderCell: (row) => (
            <Text type="body" hasTabularNumbers>
              {row.after === null ? "—" : formatBytes(row.after)}
            </Text>
          ),
        },
        {
          key: "change",
          header: "Change",
          width: pixel(96),
          align: "end",
          renderCell: (row) =>
            row.before !== null && row.after !== null ? (
              <Badge
                variant={row.after <= row.before ? "success" : "warning"}
                label={formatChange(row.before, row.after)}
              />
            ) : (
              <Text type="supporting">—</Text>
            ),
        },
        {
          key: "status",
          header: "Status",
          width: pixel(120),
          renderCell: (row) => (
            <HStack gap={2} vAlign="center">
              <StatusDot
                variant={RESULT_STATUS[row.status].dot}
                label={RESULT_STATUS[row.status].label}
                isPulsing={row.status === "running"}
              />
              <Text type="body">{RESULT_STATUS[row.status].label}</Text>
            </HStack>
          ),
        },
        {
          key: "actions",
          header: "",
          width: pixel(112),
          align: "end",
          renderCell: actions,
        },
      ]}
    />
  );
}
