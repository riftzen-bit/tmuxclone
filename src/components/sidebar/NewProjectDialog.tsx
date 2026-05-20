import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen } from "lucide-react";

import { useStore } from "@/store";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

function basename(p: string): string {
  const cleaned = p.replace(/[/\\]+$/, "");
  const idx = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

export function NewProjectDialog({ open: isOpen, onOpenChange }: Props) {
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const createProject = useStore((s) => s.createProject);

  const pickFolder = async () => {
    const picked = await open({
      directory: true,
      multiple: false,
      title: "Select project folder",
    });
    if (typeof picked === "string") {
      setPath(picked);
      if (!name) setName(basename(picked));
    }
  };

  const submit = async () => {
    if (!name.trim() || !path.trim()) return;
    setBusy(true);
    try {
      await createProject(name.trim(), path.trim());
      setName("");
      setPath("");
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            Add a folder as a workspace. Terminals you open will start in this
            directory.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="proj-path">Folder</Label>
            <div className="flex gap-2">
              <Input
                id="proj-path"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="/home/you/projects/something"
              />
              <Button type="button" variant="secondary" onClick={pickFolder}>
                <FolderOpen className="mr-1 h-4 w-4" />
                Browse
              </Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="proj-name">Name</Label>
            <Input
              id="proj-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="my-project"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={!name.trim() || !path.trim() || busy}
          >
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
