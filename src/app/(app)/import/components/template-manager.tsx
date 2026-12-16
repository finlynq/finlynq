"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Pencil, Trash2, BookTemplate } from "lucide-react";
import type { ImportTemplate } from "@/lib/import-templates";
import { EditTemplateDialog } from "./edit-template-dialog";

interface TemplateManagerProps {
  templates: ImportTemplate[];
  accounts: string[];
  onDeleted: (id: number) => void;
  onUpdated: (template: ImportTemplate) => void;
}

export function TemplateManager({ templates, accounts, onDeleted, onUpdated }: TemplateManagerProps) {
  const t = useTranslations("import.templates");
  const [editing, setEditing] = useState<ImportTemplate | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);

  const deleteTemplate = async (id: number) => {
    setDeleting(id);
    try {
      const res = await fetch(`/api/import/templates/${id}`, { method: "DELETE" });
      if (res.ok) onDeleted(id);
    } catch {
      // ignore
    } finally {
      setDeleting(null);
    }
  };

  if (templates.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center">
          <BookTemplate className="h-8 w-8 mx-auto text-muted-foreground/40 mb-2" />
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
          <p className="text-xs text-muted-foreground mt-1">
            {t("emptyHint")}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">{t("title", { count: templates.length })}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y">
            {templates.map((tpl) => (
              <div key={tpl.id} className="flex items-center gap-3 px-4 py-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate"><bdi>{tpl.name}</bdi></p>
                  <p className="text-xs text-muted-foreground">
                    {t("headers", { count: tpl.fileHeaders.length })}
                    {tpl.defaultAccount && <> · <bdi>{tpl.defaultAccount}</bdi></>}
                    {tpl.isDefault && <> · <Badge variant="secondary" className="text-[10px] px-1 py-0">{t("default")}</Badge></>}
                  </p>
                </div>
                <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setEditing(tpl)}>
                  <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  onClick={() => deleteTemplate(tpl.id)}
                  disabled={deleting === tpl.id}
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                </Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <EditTemplateDialog
        open={editing !== null}
        onOpenChange={(o) => { if (!o) setEditing(null); }}
        template={editing}
        accounts={accounts}
        onSaved={(updated) => {
          onUpdated(updated);
          setEditing(null);
        }}
      />
    </>
  );
}
