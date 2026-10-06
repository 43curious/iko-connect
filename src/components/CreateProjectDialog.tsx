import { Plus } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog';

export default function CreateProjectDialog({ csrf, label = 'New project' }: { csrf: string; label?: string }) {
  return <Dialog>
    <DialogTrigger asChild><Button className="new-project-trigger"><Plus />{label}</Button></DialogTrigger>
    <DialogContent aria-modal="true" className="create-dialog">
      <DialogHeader><DialogTitle>New project</DialogTitle><DialogDescription>Give your system a name. You can change it later.</DialogDescription></DialogHeader>
      <form method="post" action="/app/">
        <input type="hidden" name="csrf" value={csrf} /><input type="hidden" name="action" value="create" />
        <label className="project-name-label">Project name<Input name="title" placeholder="Studio infrastructure" maxLength={120} required autoFocus /></label>
        <DialogFooter><DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose><Button type="submit">Create and open</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
