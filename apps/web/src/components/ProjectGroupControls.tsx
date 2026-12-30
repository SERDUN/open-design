import { useId, useState } from 'react';
import { Dialog, DialogDescription, DialogFooter, DialogTitle } from '@open-design/components';
import type { ProjectGroup } from '@open-design/contracts';
import { saveProjectGroup, type ProjectGroups } from '../collab/useProjectGroups';
import { randomUUID } from '../utils/uuid';
import { useT } from '../i18n';
import type { Project } from '../types';
import { Icon } from './Icon';

interface ProjectGroupControlsProps {
  catalog: ProjectGroups;
  projects: Project[];
  selectedGroupId: string | null;
  onSelectGroup: (id: string | null) => void;
}

export function ProjectGroupControls({ catalog, projects, selectedGroupId, onSelectGroup }: ProjectGroupControlsProps) {
  const t = useT();
  const [editing, setEditing] = useState<ProjectGroup | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ProjectGroup | null>(null);
  const deleteTitle = useId();
  const active = catalog.groups.find((group) => group.id === selectedGroupId);

  function togglePin(group: ProjectGroup) {
    void catalog.update((groups) => groups.map((item) => item.id === group.id
      ? { ...item, pinned: !item.pinned, expanded: !item.pinned || item.expanded }
      : item));
  }

  return (
    <div className="project-groups">
      {catalog.failed ? <p role="alert">{t('projectGroups.failed')}</p> : null}
      <div className="project-groups__folders" aria-label={t('projectGroups.title')} role="group">
        {catalog.groups.length > 0 ? (
          <button type="button" className="recent-projects__filter" aria-pressed={!active} onClick={() => onSelectGroup(null)}>
            {t('projectGroups.ungrouped')}
          </button>
        ) : null}
        {catalog.groups.map((group) => (
          <button key={group.id} type="button" className="recent-projects__filter" aria-pressed={active?.id === group.id}
            onClick={() => onSelectGroup(group.id)}>
            <Icon name={active?.id === group.id ? 'folder-filled' : 'folder'} size={15} />
            {group.name}
          </button>
        ))}
        <button type="button" className="recent-projects__filter" disabled={!catalog.ready || catalog.pending} onClick={() => setEditing('new')}>
          <Icon name="plus" size={15} /> {t('projectGroups.new')}
        </button>
      </div>
      {active ? (
        <div className="project-groups__folders">
          <button type="button" className="recent-projects__filter" onClick={() => setEditing(active)}>
            {t('projectGroups.edit')}
          </button>
          <button type="button" className="recent-projects__filter" disabled={catalog.pending} onClick={() => togglePin(active)}>
            {t(active.pinned ? 'projectGroups.unpin' : 'projectGroups.pin')}
          </button>
          <button type="button" className="recent-projects__filter" onClick={() => setDeleting(active)}>
            {t('projectGroups.remove')}
          </button>
        </div>
      ) : null}
      {editing ? (
        <ProjectGroupEditor
          group={editing === 'new' ? undefined : editing}
          groups={catalog.groups}
          projects={projects}
          onClose={() => setEditing(null)}
          pending={catalog.pending}
          failed={catalog.failed}
          onSave={async (group) => {
            if (!await catalog.update((groups) => saveProjectGroup(groups, group))) return;
            onSelectGroup(group.id);
            setEditing(null);
          }}
        />
      ) : null}
      {deleting ? (
        <Dialog className="modal-confirm" closeOnEscape onClose={() => setDeleting(null)} ariaLabelledBy={deleteTitle}>
          <DialogTitle id={deleteTitle}>{t('projectGroups.remove')}</DialogTitle>
          <DialogDescription>{t('projectGroups.removeDescription')}</DialogDescription>
          <DialogFooter className="row">
            <button type="button" onClick={() => setDeleting(null)}>{t('designs.renameCancel')}</button>
            <button type="button" className="primary" disabled={catalog.pending} onClick={async () => {
              if (!await catalog.update((groups) => groups.filter((group) => group.id !== deleting.id))) return;
              onSelectGroup(null);
              setDeleting(null);
            }}>{t('projectGroups.remove')}</button>
          </DialogFooter>
        </Dialog>
      ) : null}
    </div>
  );
}

function ProjectGroupEditor({ group, groups, projects, pending, failed, onClose, onSave }: {
  group?: ProjectGroup;
  groups: ProjectGroup[];
  projects: Project[];
  pending: boolean;
  failed: boolean;
  onClose: () => void;
  onSave: (group: ProjectGroup) => Promise<void>;
}) {
  const t = useT();
  const title = useId();
  const [name, setName] = useState(group?.name ?? '');
  const [selected, setSelected] = useState(() => new Set(group?.projectIds));
  const normalizedName = name.trim();
  const duplicate = groups.some((entry) => entry.id !== group?.id && entry.name.toLowerCase() === normalizedName.toLowerCase());
  const canSave = normalizedName.length > 0 && !duplicate && !pending;

  return (
    <Dialog as="form" className="modal-rename project-groups__editor" closeOnEscape onClose={onClose} ariaLabelledBy={title}
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        void onSave({
          id: group?.id ?? randomUUID(),
          name: normalizedName,
          projectIds: [...selected],
          pinned: group?.pinned ?? false,
          expanded: group?.expanded ?? true,
        });
      }}>
      <DialogTitle id={title}>{t(group ? 'projectGroups.edit' : 'projectGroups.new')}</DialogTitle>
      <label>
        {t('projectGroups.name')}
        <input type="text" maxLength={80} autoFocus value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {duplicate ? <p role="alert">{t('projectGroups.duplicate')}</p> : null}
      {failed ? <p role="alert">{t('projectGroups.failed')}</p> : null}
      <fieldset className="project-groups__members">
        <legend>{t('projectGroups.members')}</legend>
        {projects.map((project) => {
          const owner = groups.find((entry) => entry.id !== group?.id && entry.projectIds.includes(project.id));
          return (
            <label key={project.id}>
              <input type="checkbox" checked={selected.has(project.id)} onChange={(event) => {
                const checked = event.target.checked;
                setSelected((previous) => {
                  const next = new Set(previous);
                  if (checked) next.add(project.id);
                  else next.delete(project.id);
                  return next;
                });
              }} />
              <span>{project.name}{owner ? <small>{owner.name}</small> : null}</span>
            </label>
          );
        })}
      </fieldset>
      <DialogFooter className="row">
        <button type="button" onClick={onClose}>{t('designs.renameCancel')}</button>
        <button type="submit" className="primary" disabled={!canSave}>{t('designs.renameSave')}</button>
      </DialogFooter>
    </Dialog>
  );
}

export function PinnedProjectGroups({ catalog, projects, onOpen, isShared }: {
  catalog: ProjectGroups;
  projects: Project[];
  onOpen?: (projectId: string) => void | Promise<unknown>;
  isShared?: (projectId: string) => boolean;
}) {
  const pinned = catalog.groups.filter((group) => group.pinned);
  if (pinned.length === 0) return null;
  return (
    <div className="project-groups__rail">
      {pinned.map((group) => {
        const members = projects.filter((project) => group.projectIds.includes(project.id) && !isShared?.(project.id));
        return (
          <div className="entry-nav-rail__recent" key={group.id}>
            <button type="button" className="entry-nav-rail__recent-head" aria-expanded={group.expanded}
              disabled={catalog.pending} onClick={() => void catalog.update((groups) => groups.map((item) => (
                item.id === group.id ? { ...item, expanded: !item.expanded } : item
              )))}>
              <Icon name="folder" size={15} />
              <span className="entry-nav-rail__recent-title">{group.name}</span>
              <Icon className="entry-nav-rail__recent-chevron" name={group.expanded ? 'chevron-down' : 'chevron-right'} size={13} />
            </button>
            {group.expanded ? (
              <ul className="project-groups__rail-members">
                {members.map((project) => (
                  <li key={project.id}>
                    <button className="entry-nav-rail__recent-item" type="button" title={project.name} onClick={() => void onOpen?.(project.id)}>
                      <Icon name="file" size={14} />
                      <span className="entry-nav-rail__recent-name">{project.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
