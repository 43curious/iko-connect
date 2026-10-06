// Run against `astro dev --background` with Node 22+.
// Optional authenticated check: set IKO_CHECK_EMAIL and IKO_CHECK_PASSWORD.
import assert from 'node:assert/strict';

const base = new URL(process.env.IKO_CHECK_URL ?? 'http://localhost:4322');
let cookie = '', csrf, projectId;
const request = (path, options = {}) => fetch(new URL(path, base), {
  ...options, redirect: 'manual',
  headers: { Origin: base.origin, ...(cookie ? { Cookie: cookie } : {}), ...options.headers },
});
const page = async path => {
  const response = await request(path);
  assert.equal(response.status, 200, `${path} did not load`);
  return response.text();
};
const post = form => request('/app/', { method: 'POST', body: new URLSearchParams({ csrf, ...form }) });

try {
  const home = await page('/');
  for (const marker of ['editor-preview', 'id="workflow"', 'id="features"', 'id="deliver"', 'skip-link']) {
    assert(home.includes(marker), `Landing page is missing ${marker}`);
  }
  assert(!home.includes('/product/feature-'), 'Landing page still requests placeholder images');
  console.log('Landing page smoke check passed.');

  const email = process.env.IKO_CHECK_EMAIL, password = process.env.IKO_CHECK_PASSWORD;
  if (email || password) {
    assert(email && password, 'Set both IKO_CHECK_EMAIL and IKO_CHECK_PASSWORD');
    const login = await request('/login/', { method: 'POST', body: new URLSearchParams({ email, password, next: '/app/' }) });
    assert.equal(login.status, 303, 'Login failed');
    cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    const dashboard = await page('/app/');
    csrf = dashboard.match(/name="csrf" value="([^"]+)"/)?.[1];
    assert(csrf, 'Dashboard has no CSRF token');
    for (const marker of ['workspace-sidebar', 'project-section ui-panel', 'new-project-trigger', 'data-slot="button"']) {
      assert(dashboard.includes(marker), `Project manager is missing ${marker}`);
    }
    const title = `Workspace smoke check ${Date.now()}`;
    const created = await post({ action: 'create', title });
    assert.equal(created.status, 303, 'Project creation failed');
    projectId = created.headers.get('location')?.match(/\/app\/([^/]+)\//)?.[1];
    assert(projectId, 'Created project has no editor URL');
    const editor = await page(`/app/${projectId}/`);
    assert(editor.includes('<astro-island'), 'Editor island is missing');
    assert(editor.includes('client="only"'), 'Editor is not configured to hydrate');
    const projects = await page('/app/');
    assert(projects.includes(`aria-label="Open ${title}"`), 'Created project is not accessible from its card');
    const renamed = await post({ action: 'rename', projectId, title: `Renamed ${title}` });
    assert.equal(renamed.status, 303, 'Project rename failed');
    assert((await page('/app/')).includes(`Open Renamed ${title}`), 'Renamed project card did not update');
    console.log('Project manager, create/open editor, and rename smoke checks passed.');
  } else {
    console.log('Authenticated checks skipped; set IKO_CHECK_EMAIL and IKO_CHECK_PASSWORD to enable them.');
  }
} finally {
  if (projectId && csrf) {
    const deleted = await request(`/api/projects/${projectId}`, { method: 'DELETE', headers: { 'X-CSRF-Token': csrf } });
    assert.equal(deleted.status, 200, 'Temporary project cleanup failed');
    assert(!(await page('/app/')).includes(`/app/${projectId}/`), 'Deleted project is still listed');
    console.log('Temporary project deleted.');
  }
  if (csrf) await post({ action: 'logout' });
}
