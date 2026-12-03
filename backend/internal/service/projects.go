package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"docktun/internal/db"
	"github.com/google/uuid"
)

const projectBackupLimit int64 = 512 << 20
const completedProjectOperationLimit = 100
const projectOperationOutputLimit = 1 << 20
const projectOperationLineLimit = 2048

var ErrProjectBusy = errors.New("a project operation is already running")
var ErrProjectOperationNotFound = errors.New("project operation output is unavailable or expired")

type Project struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`
	Path        string `json:"path"`
	RepoURL     string `json:"repo_url"`
	GitUsername string `json:"git_username"`
	GitToken    string `json:"git_token,omitempty"`
	CreatedAt   string `json:"created_at"`
}

type FileInfo struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	IsDir   bool   `json:"is_dir"`
	Size    int64  `json:"size"`
	ModTime string `json:"mod_time"`
}

type Projects struct {
	requireMountInspection func() bool
	db                     *db.DB
	selfPath               string
	mu                     sync.Mutex
	outMu                  sync.RWMutex
	outputs                map[int]*projectOutput
	operations             map[string]*projectOutput
	active                 map[int]bool
	completed              []string
	runDocker              func(context.Context, ...string) ([]byte, error)
}

type projectOutput struct {
	ID        string
	ProjectID int
	Lines     []string
	Done      bool
	Bytes     int
	Truncated bool
	Failed    bool
}

func NewProjects(database *db.DB, selfPath string) *Projects {
	return &Projects{db: database, selfPath: selfPath, outputs: make(map[int]*projectOutput), runDocker: providerDocker}
}

// SetRequireMountInspectionForTest overrides mount inspection requirements for host-level test environments.
func (s *Projects) SetRequireMountInspectionForTest(fn func() bool) {
	s.requireMountInspection = fn
}

func (s *Projects) GetOutput(id int) ([]string, bool) {
	s.outMu.RLock()
	defer s.outMu.RUnlock()
	o, ok := s.outputs[id]
	if !ok {
		return nil, true
	}
	return projectOutputLines(o), o.Done
}

// GetOperationOutput isolates observers from a later operation on the same project.
func (s *Projects) GetOperationOutput(projectID int, operationID string) ([]string, bool, error) {
	s.outMu.RLock()
	defer s.outMu.RUnlock()
	output, ok := s.operations[operationID]
	if !ok || output.ProjectID != projectID {
		return nil, false, ErrProjectOperationNotFound
	}
	return projectOutputLines(output), output.Done, nil
}

func (s *Projects) reserveProject(id int) error {
	s.outMu.Lock()
	defer s.outMu.Unlock()
	if s.active[id] {
		return ErrProjectBusy
	}
	if s.active == nil {
		s.active = make(map[int]bool)
	}
	s.active[id] = true
	return nil
}

func (s *Projects) releaseProject(id int) {
	s.outMu.Lock()
	delete(s.active, id)
	s.outMu.Unlock()
}

func (s *Projects) beginOutput(id int) (string, error) {
	if err := s.reserveProject(id); err != nil {
		return "", err
	}
	s.outMu.Lock()
	defer s.outMu.Unlock()
	if s.outputs == nil {
		s.outputs = make(map[int]*projectOutput)
	}
	if s.operations == nil {
		s.operations = make(map[string]*projectOutput)
	}
	output := &projectOutput{ID: uuid.NewString(), ProjectID: id}
	s.outputs[id] = output
	s.operations[output.ID] = output
	return output.ID, nil
}

func (s *Projects) finishOutput(id int, onDone func(string)) {
	s.outMu.RLock()
	output := s.outputs[id]
	lines := projectOutputLines(output)
	s.outMu.RUnlock()
	if onDone != nil {
		onDone(strings.Join(lines, "\n"))
	}
	s.outMu.Lock()
	output.Done = true
	delete(s.active, id)
	s.completed = append(s.completed, output.ID)
	if len(s.completed) > completedProjectOperationLimit {
		delete(s.operations, s.completed[0])
		s.completed = s.completed[1:]
	}
	s.outMu.Unlock()
}

func (s *Projects) clearOutput(id int) {
	s.outMu.Lock()
	s.outputs[id] = &projectOutput{}
	s.outMu.Unlock()
}

func projectOutputLines(output *projectOutput) []string {
	lines := make([]string, 0, len(output.Lines)+1)
	if output.Truncated {
		marker := "[WARN] Earlier project output was truncated."
		if output.Failed {
			marker = "[ERROR] Project reported an error and earlier output was truncated."
		}
		lines = append(lines, marker)
	}
	return append(lines, output.Lines...)
}

func (s *Projects) appendOutput(id int, line string) {
	s.outMu.Lock()
	defer s.outMu.Unlock()
	output, ok := s.outputs[id]
	if !ok {
		return
	}
	if strings.Contains(line, "[ERROR]") {
		output.Failed = true
	}
	if len(line) > projectOperationOutputLimit {
		line = strings.Clone(line[len(line)-projectOperationOutputLimit:])
		output.Truncated = true
	}
	output.Lines = append(output.Lines, line)
	output.Bytes += len(line)
	for output.Bytes > projectOperationOutputLimit || len(output.Lines) > projectOperationLineLimit {
		output.Bytes -= len(output.Lines[0])
		output.Lines[0] = ""
		output.Lines = output.Lines[1:]
		output.Truncated = true
	}
}

func (s *Projects) List() ([]Project, error) {

	rows, err := s.db.Query("SELECT id, name, path, repo_url, git_username, git_token, created_at FROM projects ORDER BY name")
	if err != nil {
		return nil, err
	}

	defer rows.Close()

	var projects []Project
	for rows.Next() {
		var p Project
		if err := rows.Scan(&p.ID, &p.Name, &p.Path, &p.RepoURL, &p.GitUsername, &p.GitToken, &p.CreatedAt); err != nil {
			return nil, err
		}
		p.GitToken = maskToken(p.GitToken)
		projects = append(projects, p)
	}
	return projects, rows.Err()
}

// Cleanup is explicit and only removes records with identical project metadata.
// A provider-like name or an inaccessible host path does not make a stack orphaned.
func (s *Projects) PruneDuplicates() (int, error) {
	result, err := s.db.Exec(`DELETE FROM projects WHERE id NOT IN (
  SELECT MIN(id) FROM projects GROUP BY name,path,repo_url,git_username,git_token,
  (SELECT source FROM project_storage_reviews WHERE project_id=projects.id),
  (SELECT files FROM project_compose_sources WHERE project_id=projects.id)
 )`)
	if err != nil {
		return 0, err
	}
	count, err := result.RowsAffected()
	return int(count), err
}

// ProjectsRoot uses the persistent mount in the distributed image, and an
// absolute local folder when running the backend directly during development.
func ProjectsRoot() string {
	if info, err := os.Stat("/opt/projects"); err == nil && info.IsDir() {
		return "/opt/projects"
	}
	root, _ := filepath.Abs("./projects")
	return root
}

var ErrProjectConflict = errors.New("stack name or folder is already registered")

func (s *Projects) Create(name, path, repoURL, gitUsername, gitToken string) (Project, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return Project{}, err
	}
	path = absolute
	if s.isSelf(path) {
		return Project{}, fmt.Errorf("cannot add DockTun itself as a project")
	}

	// Check and insert atomically without waiting for the long-running Compose
	// action mutex. Creation never renames a saved stack or erases credentials.
	res, err := s.db.Exec(`INSERT INTO projects (name,path,repo_url,git_username,git_token)
		SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM projects WHERE path=? OR lower(name)=lower(?))`,
		name, path, repoURL, gitUsername, gitToken, path, name)
	if err != nil {
		return Project{}, err
	}
	count, err := res.RowsAffected()
	if err != nil {
		return Project{}, err
	}
	if count == 0 {
		var existing Project
		if err := s.db.QueryRow("SELECT id,name,path FROM projects WHERE path=? OR lower(name)=lower(?) ORDER BY id LIMIT 1", path, name).Scan(&existing.ID, &existing.Name, &existing.Path); err != nil {
			return Project{}, ErrProjectConflict
		}
		return Project{}, fmt.Errorf("%w: %q at %s already exists; manage or delete that stack in your Stacks list, or choose a different name and folder", ErrProjectConflict, existing.Name, existing.Path)
	}

	id, _ := res.LastInsertId()
	return Project{ID: int(id), Name: name, Path: path, RepoURL: repoURL, GitUsername: gitUsername}, nil
}

func (s *Projects) GetByPath(path string) (*Project, error) {
	var p Project
	err := s.db.QueryRow("SELECT id, name, path, repo_url, git_username, git_token, created_at FROM projects WHERE path = ?", path).
		Scan(&p.ID, &p.Name, &p.Path, &p.RepoURL, &p.GitUsername, &p.GitToken, &p.CreatedAt)
	if err != nil {
		return nil, err
	}
	p.GitToken = maskToken(p.GitToken)
	return &p, nil
}

func (s *Projects) GetByName(name string) (*Project, error) {
	var p Project
	err := s.db.QueryRow("SELECT id, name, path, repo_url, git_username, git_token, created_at FROM projects WHERE name = ?", name).
		Scan(&p.ID, &p.Name, &p.Path, &p.RepoURL, &p.GitUsername, &p.GitToken, &p.CreatedAt)
	if err != nil {
		return nil, err
	}
	p.GitToken = maskToken(p.GitToken)
	return &p, nil
}

func (s *Projects) Update(id int, name, path, repoURL, gitUsername, gitToken string) error {
	if s.isSelf(path) {
		return fmt.Errorf("cannot set path to DockTun itself")
	}
	current, err := s.GetByID(id)
	if err != nil {
		return err
	}
	if strings.HasPrefix(gitToken, "****") && gitToken != "****" && gitToken != maskToken(current.GitToken) {
		return fmt.Errorf("saved Git token has changed; reload the project settings before saving")
	}
	if gitToken == "" || gitToken == "****" || gitToken == maskToken(current.GitToken) {
		_, err := s.db.Exec("UPDATE projects SET name=?, path=?, repo_url=?, git_username=? WHERE id=?",
			name, path, repoURL, gitUsername, id)
		return err
	}
	_, err = s.db.Exec("UPDATE projects SET name=?, path=?, repo_url=?, git_username=?, git_token=? WHERE id=?",
		name, path, repoURL, gitUsername, gitToken, id)
	return err
}

func (s *Projects) isSelf(path string) bool {
	if s.selfPath == "" {
		return false
	}
	cleanTarget := filepath.Clean(path)
	if abs, err := filepath.Abs(path); err == nil {
		cleanTarget = abs
	}
	cleanSelf := filepath.Clean(s.selfPath)
	if abs, err := filepath.Abs(s.selfPath); err == nil {
		cleanSelf = abs
	}
	return strings.TrimRight(cleanTarget, "/") == strings.TrimRight(cleanSelf, "/")
}

// DeleteProject removes stack resources by their exact Compose project label.
// Compose working_dir labels refer to the daemon host, not necessarily a path
// accessible inside DockTun. Never depend on that path to remove resources.
func (s *Projects) DeleteProject(id int, down bool, removeFiles bool) error {
	if err := s.reserveProject(id); err != nil {
		return err
	}
	defer s.releaseProject(id)
	s.mu.Lock()
	defer s.mu.Unlock()
	p, err := s.GetByID(id)
	if err != nil {
		return err
	}
	if s.isSelf(p.Path) {
		return fmt.Errorf("cannot delete DockTun itself as a project")
	}
	if removeFiles {
		if err := s.validateProjectRemoval(p.Path); err != nil {
			return err
		}
	}
	if down {
		if err := s.removeStackResources(p.Name); err != nil {
			return err
		}
	}
	if removeFiles {
		if err := os.RemoveAll(filepath.Clean(p.Path)); err != nil {
			return fmt.Errorf("containers removed but project files could not be deleted: %w", err)
		}
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, table := range []string{"project_storage_reviews", "project_compose_sources"} {
		if _, err := tx.Exec("DELETE FROM "+table+" WHERE project_id=?", id); err != nil {
			return err
		}
	}
	if _, err := tx.Exec("DELETE FROM projects WHERE id=?", id); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Projects) removeStackResources(name string) error {
	if strings.TrimSpace(name) == "" {
		return fmt.Errorf("stack has no Compose project name")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	filter := "label=com.docker.compose.project=" + name
	out, err := s.runDocker(ctx, "ps", "-aq", "--no-trunc", "--filter", filter)
	if err != nil {
		return fmt.Errorf("could not find stack containers: %w", err)
	}
	ids := strings.Fields(string(out))
	// Refuse to remove the app even when an imported stack has an incorrect path.
	if len(ids) > 0 {
		out, err = s.runDocker(ctx, append([]string{"inspect"}, ids...)...)
		if err != nil {
			return fmt.Errorf("could not verify stack containers: %w", err)
		}
		var containers []struct {
			ID     string `json:"Id"`
			Name   string `json:"Name"`
			Config struct {
				Labels map[string]string `json:"Labels"`
			} `json:"Config"`
		}
		if json.Unmarshal(out, &containers) != nil || len(containers) != len(ids) {
			return fmt.Errorf("invalid stack container inspection")
		}
		hostname, _ := os.Hostname()
		selfName := os.Getenv("DOCKTUN_CONTAINER")
		if selfName == "" {
			selfName = "docktun"
		}
		for _, c := range containers {
			if c.Config.Labels["com.docker.compose.project"] != name {
				return fmt.Errorf("container does not belong to selected stack")
			}
			if c.ID == hostname || strings.HasPrefix(c.ID, hostname) && len(hostname) >= 12 || strings.TrimPrefix(c.Name, "/") == selfName {
				return fmt.Errorf("cannot delete the stack running DockTun")
			}
		}
		if _, err := s.runDocker(ctx, append([]string{"stop", "--time", "10"}, ids...)...); err != nil {
			return fmt.Errorf("could not stop stack containers: %w", err)
		}
		if _, err := s.runDocker(ctx, append([]string{"rm"}, ids...)...); err != nil {
			return fmt.Errorf("could not remove stack containers: %w", err)
		}
	}
	out, err = s.runDocker(ctx, "network", "ls", "-q", "--filter", filter)
	if err != nil {
		return fmt.Errorf("could not find stack networks: %w", err)
	}
	for _, network := range strings.Fields(string(out)) {
		if _, err := s.runDocker(ctx, "network", "rm", network); err != nil {
			return fmt.Errorf("could not remove stack network: %w", err)
		}
	}
	// No -v: named and anonymous volumes, images and external networks survive.
	return nil
}

// DeleteOptions checks the same folder policy enforced again during deletion.
// This is advisory: files can change after the dialog is opened.
type ProjectDeleteOptions struct {
	Path           string `json:"path"`
	CanRemoveFiles bool   `json:"can_remove_files"`
	Reason         string `json:"reason,omitempty"`
}

func (s *Projects) DeleteOptions(id int) (ProjectDeleteOptions, error) {
	project, err := s.GetByID(id)
	if err != nil {
		return ProjectDeleteOptions{}, err
	}
	options := ProjectDeleteOptions{Path: project.Path}
	if err := s.validateProjectRemoval(project.Path); err != nil {
		switch {
		case errors.Is(err, os.ErrNotExist):
			options.Reason = "This folder is not available inside DockTun. You can still remove the stack containers."
		case errors.Is(err, os.ErrPermission):
			options.Reason = "DockTun cannot access this folder. You can still remove the stack containers."
		default:
			options.Reason = err.Error()
		}
		return options, nil
	}
	options.CanRemoveFiles = true
	return options, nil
}

func (s *Projects) validateProjectRemoval(projectPath string) error {
	if strings.TrimSpace(projectPath) == "" {
		return fmt.Errorf("stack has no accessible project directory; leave file removal unchecked")
	}
	target, err := filepath.Abs(projectPath)
	if err != nil {
		return err
	}
	resolved, err := filepath.EvalSymlinks(target)
	if err != nil {
		return fmt.Errorf("project directory is not accessible inside DockTun; leave file removal unchecked: %w", err)
	}
	if resolved != target {
		return fmt.Errorf("refusing to delete a project directory through a symbolic link")
	}
	// File cleanup is limited to mounted/managed projects, never a host path
	// guessed from container labels. Ancestors of DockTun are protected too.
	roots := []string{"/opt/projects", "./projects"}
	allowed := false
	for _, root := range roots {
		base, _ := filepath.Abs(root)
		rel, err := filepath.Rel(base, target)
		if err == nil && rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
			allowed = true
		}
	}
	if !allowed {
		return fmt.Errorf("file removal is only available for directories inside DockTun's projects folder; leave it unchecked to remove containers only")
	}
	if s.selfPath != "" {
		self, _ := filepath.Abs(s.selfPath)
		rel, err := filepath.Rel(target, self)
		if err == nil && (rel == "." || rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator))) {
			return fmt.Errorf("cannot delete DockTun's directory or its parent")
		}
	}
	info, err := os.Stat(target)
	if err != nil || !info.IsDir() {
		return fmt.Errorf("project path is not a directory")
	}
	return nil
}

func (s *Projects) Delete(id int) error {
	return s.DeleteProject(id, false, false)
}

func (s *Projects) GetByID(id int) (Project, error) {
	var p Project
	err := s.db.QueryRow("SELECT id, name, path, repo_url, git_username, git_token, created_at FROM projects WHERE id = ?", id).
		Scan(&p.ID, &p.Name, &p.Path, &p.RepoURL, &p.GitUsername, &p.GitToken, &p.CreatedAt)
	return p, err
}

func (s *Projects) ComposeAction(id int, path string, onDone func(string), args ...string) (string, error) {
	operationID, err := s.beginOutput(id)
	if err != nil {
		return "", err
	}
	go func() {
		defer s.finishOutput(id, onDone)
		if _, err := s.GetByID(id); err != nil {
			s.appendOutput(id, "[ERROR] project is no longer available: "+err.Error())
			return
		}
		s.runComposeToBuffer(id, path, args...)
	}()
	return operationID, nil
}

func (s *Projects) DeployStream(id int, p Project, ref string, onDone func(string)) (string, error) {
	operationID, err := s.beginOutput(id)
	if err != nil {
		return "", err
	}
	go func() {
		defer s.finishOutput(id, onDone)
		if _, err := s.GetByID(id); err != nil {
			s.appendOutput(id, "[ERROR] project is no longer available: "+err.Error())
			return
		}

		if p.RepoURL == "" && p.GitToken == "" {
			s.appendOutput(id, "[STEP] Pulling latest images...")
			if !s.runComposeToBuffer(id, p.Path, "pull") {
				return
			}
			s.appendOutput(id, "[STEP] Starting containers...")
			s.runComposeToBuffer(id, p.Path, "up", "-d")
			return
		}
		directory, err := s.resolveProjectDirectory(p.Path, false)
		if err != nil {
			s.appendOutput(id, "[ERROR] "+err.Error())
			return
		}
		if directory.ReadOnly {
			s.appendOutput(id, "[ERROR] stack folder is mounted read-only in DockTun; Git deployment requires a writable mount")
			return
		}

		remoteURL := s.buildAuthURL(p)
		if remoteURL != "" {
			cmd := exec.Command("git", "remote", "set-url", "origin", remoteURL)
			cmd.Dir = directory.Path
			cmd.CombinedOutput()
		}

		sanitize := func(msg string) string {
			return redactProjectGitOutput(msg, p.GitToken)
		}

		ref = strings.TrimSpace(ref)
		if ref == "" || strings.HasPrefix(ref, "-") || strings.ContainsAny(ref, " \t\r\n") {
			s.appendOutput(id, "[ERROR] invalid git reference")
			return
		}

		s.appendOutput(id, "[STEP] git fetch --all")
		if out, err := s.runGit(p.Path, "fetch", "--all"); err != nil {
			s.appendOutput(id, sanitize("[ERROR] git fetch failed: "+out))
			return
		}

		s.appendOutput(id, "[STEP] git checkout "+ref)
		if out, err := s.runGit(p.Path, "checkout", ref, "--"); err != nil {
			s.appendOutput(id, sanitize("[ERROR] git checkout failed: "+out))
			return
		}

		s.appendOutput(id, "[STEP] git pull origin "+ref)
		if out, err := s.runGit(p.Path, "pull", "origin", ref); err != nil {
			s.appendOutput(id, sanitize("[ERROR] git pull failed: "+out))
			return
		}

		s.appendOutput(id, "[STEP] docker compose up -d --build")
		s.runComposeToBuffer(id, p.Path, "up", "-d", "--build")
	}()
	return operationID, nil
}

func (s *Projects) runComposeToBuffer(id int, path string, args ...string) bool {
	directory, err := s.resolveProjectDirectory(path, false)
	if err != nil {
		s.appendOutput(id, "[ERROR] "+err.Error())
		return false
	}
	path = directory.Path
	root, err := directory.open(false)
	if err != nil {
		s.appendOutput(id, "[ERROR] "+err.Error())
		return false
	}
	defer root.Close()
	files, err := storedComposeSources(s.db, id)
	if err != nil {
		s.appendOutput(id, "[ERROR] "+err.Error())
		return false
	}
	knownSources := len(files) > 0
	if !knownSources {
		files = []string{"docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"}
	}
	sources := []string{}
	for _, name := range files {
		if _, err := readProjectFile(root, name); err != nil {
			if !knownSources && os.IsNotExist(err) {
				continue
			}
			s.appendOutput(id, "[ERROR] cannot read Compose source "+name+": "+err.Error())
			return false
		}
		sources = append(sources, filepath.Join(path, name))
		if !knownSources {
			break
		}
	}
	if len(sources) > 0 && !directory.ReadOnly {
		SanitizeComposeFile(sources[0])
	}

	// Pre-flight check: if running "up", verify host port collisions before execution
	isUpAction := false
	for _, arg := range args {
		if arg == "up" {
			isUpAction = true
			break
		}
	}
	if isUpAction && len(sources) > 0 {
		if composeData, readErr := os.ReadFile(sources[0]); readErr == nil {
			desired := ExtractDesiredPortsFromComposeContent(string(composeData))
			if len(desired) > 0 {
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				collisions, colErr := CheckPortCollisions(ctx, desired)
				cancel()
				if colErr == nil && len(collisions) > 0 {
					for _, col := range collisions {
						s.appendOutput(id, fmt.Sprintf("[WARN] Port conflict detected: port %d/%s desired for service '%s' is already in use by %s", col.Port, col.Protocol, col.ContainerName, col.OccupiedBy))
					}
				}
			}
		}
	}

	projectName := ""
	if p, err := s.GetByID(id); err == nil {
		projectName = p.Name
	}
	cmd, err := composeProjectCommandPolicy(projectName, path, sources, reviewedProject(s.db, id), args...)
	if err != nil {
		s.appendOutput(id, "[ERROR] "+err.Error())
		return false
	}

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		s.appendOutput(id, "[ERROR] "+err.Error())
		return false
	}
	cmd.Stderr = cmd.Stdout

	if err := cmd.Start(); err != nil {
		s.appendOutput(id, "[ERROR] "+err.Error())
		return false
	}

	buf := make([]byte, 4096)
	for {
		n, err := stdout.Read(buf)
		if n > 0 {
			s.appendOutput(id, strings.TrimSpace(string(buf[:n])))
		}
		if err != nil {
			break
		}
	}
	if err := cmd.Wait(); err != nil {
		s.appendOutput(id, "[ERROR] compose command exited with error: "+err.Error())
		return false
	}
	return true
}

func (s *Projects) runGit(path string, args ...string) (string, error) {
	directory, err := s.resolveProjectDirectory(path, false)
	if err != nil {
		return err.Error(), err
	}
	if directory.ReadOnly {
		return "stack folder is mounted read-only in DockTun", fmt.Errorf("Git deployment requires a writable stack folder")
	}
	cmd := exec.Command("git", args...)
	cmd.Dir = directory.Path
	out, err := cmd.CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

func (s *Projects) buildAuthURL(p Project) string {
	if p.RepoURL == "" || p.GitToken == "" {
		return ""
	}
	u, err := url.Parse(p.RepoURL)
	if err != nil {
		return ""
	}
	username := p.GitUsername
	if username == "" {
		username = "oauth2"
	}
	u.User = url.UserPassword(username, p.GitToken)
	return u.String()
}

func redactProjectGitOutput(message, token string) string {
	if token == "" {
		return message
	}
	// Git errors can print the authenticated remote URL. Its userinfo password
	// is escaped, so replacing only the raw token misses punctuation and spaces.
	escaped := strings.TrimPrefix(url.UserPassword("", token).String(), ":")
	message = strings.ReplaceAll(message, escaped, "********")
	return strings.ReplaceAll(message, token, "********")
}

func maskToken(t string) string {
	if len(t) <= 4 {
		return "****"
	}
	return "****" + t[len(t)-4:]
}

// Open a filesystem root so symlink resolution cannot escape the selected stack.
// Only an explicit create/save operation may create a missing project directory.
func (s *Projects) projectRoot(id int, create bool) (*os.Root, error) {
	p, err := s.GetByID(id)
	if err != nil {
		return nil, err
	}
	directory, err := s.resolveProjectDirectory(p.Path, create)
	if err != nil {
		return nil, err
	}
	return directory.open(create)
}

func (s *Projects) ListFiles(id int, relPath string) ([]FileInfo, error) {
	rel, err := transferPath(relPath)
	if err != nil {
		return nil, err
	}
	root, err := s.projectRoot(id, false)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	directory, err := root.Open(rel)
	if err != nil {
		return nil, err
	}
	defer directory.Close()
	entries, err := directory.ReadDir(-1)
	if err != nil {
		return nil, err
	}
	files := []FileInfo{}
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil {
			continue
		}
		files = append(files, FileInfo{
			Name: entry.Name(), Path: filepath.ToSlash(filepath.Join(rel, entry.Name())),
			IsDir: entry.IsDir(), Size: info.Size(), ModTime: info.ModTime().Format(time.RFC3339),
		})
	}
	sort.Slice(files, func(i, j int) bool {
		if files[i].IsDir != files[j].IsDir {
			return files[i].IsDir
		}
		return strings.ToLower(files[i].Name) < strings.ToLower(files[j].Name)
	})
	return files, nil
}

func (s *Projects) GetFile(id int, relPath string) (string, error) {
	rel, err := transferPath(relPath)
	if err != nil {
		return "", err
	}
	root, err := s.projectRoot(id, false)
	if err != nil {
		return "", err
	}
	defer root.Close()
	return readProjectFile(root, rel)
}

func readProjectFile(root *os.Root, rel string) (string, error) {
	info, err := root.Stat(rel)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("only regular project files can be edited")
	}
	file, err := root.Open(rel)
	if err != nil {
		return "", err
	}
	defer file.Close()
	info, err = file.Stat()
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("only regular project files can be edited")
	}
	data, err := io.ReadAll(io.LimitReader(file, 5*1024*1024+1))
	if err != nil {
		return "", err
	}
	if len(data) > 5*1024*1024 {
		return "", fmt.Errorf("file is too large (> 5MB)")
	}
	return string(data), nil
}

func (s *Projects) SaveFile(id int, relPath string, content string) error {
	rel, err := transferPath(relPath)
	if err != nil {
		return err
	}
	if rel == "." {
		return fmt.Errorf("cannot replace project root directory")
	}
	root, err := s.projectRoot(id, true)
	if err != nil {
		return err
	}
	defer root.Close()
	if err := root.MkdirAll(filepath.Dir(rel), 0755); err != nil {
		return err
	}
	if rel == ".env" {
		if err := root.WriteFile(rel, []byte(content), 0600); err != nil {
			return err
		}
		return root.Chmod(rel, 0600)
	}
	return root.WriteFile(rel, []byte(content), 0644)
}

func (s *Projects) DeleteFile(id int, relPath string) error {
	rel, err := transferPath(relPath)
	if err != nil {
		return err
	}
	if rel == "." {
		return fmt.Errorf("cannot delete project root directory")
	}
	project, err := s.GetByID(id)
	if err != nil {
		return err
	}
	directory, err := s.resolveProjectDirectory(project.Path, false)
	if err != nil {
		return err
	}
	if directory.ReadOnly {
		return fmt.Errorf("stack folder is mounted read-only in DockTun")
	}
	root, err := directory.open(false)
	if err != nil {
		return err
	}
	defer root.Close()
	return root.RemoveAll(rel)
}

func (s *Projects) CreateFile(id int, relPath string, isDir bool, content string) error {
	if !isDir {
		return s.SaveFile(id, relPath, content)
	}
	rel, err := transferPath(relPath)
	if err != nil {
		return err
	}
	root, err := s.projectRoot(id, true)
	if err != nil {
		return err
	}
	defer root.Close()
	return root.MkdirAll(rel, 0755)
}

func (s *Projects) GetComposeFile(id int) (string, string, error) {
	p, err := s.GetByID(id)
	if err != nil {
		return "", "", err
	}
	root, err := s.projectRoot(id, false)
	if err != nil {
		return "", "", err
	}
	defer root.Close()
	candidates, err := storedComposeSources(s.db, id)
	if err != nil {
		return "", "", err
	}
	knownSource := len(candidates) > 0
	if knownSource {
		candidates = candidates[:1]
	} else {
		candidates = []string{"docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"}
	}
	for _, candidate := range candidates {
		fullPath := filepath.Join(p.Path, candidate)
		content, err := readProjectFile(root, candidate)
		if err == nil {
			return candidate, content, nil
		}
		if knownSource || !os.IsNotExist(err) {
			return "", "", fmt.Errorf("cannot read Compose file %s: %w", fullPath, err)
		}
	}
	defaultTmpl := fmt.Sprintf(`services:
  %s:
    image: nginx:alpine
    container_name: %s
    restart: unless-stopped
    ports:
      - "8080:80"
`, p.Name, p.Name)
	return "docker-compose.yml", defaultTmpl, nil
}

func (s *Projects) SaveComposeFile(id int, filename string, content string) error {
	return s.SaveComposeFileWithUser(id, filename, content, "", 0)
}

func (s *Projects) SaveComposeFileWithUser(id int, filename string, content string, message string, userID int) error {
	if filename == "" {
		filename = "docker-compose.yml"
	}
	if IsDockerRunCommand(content) {
		if parsed, err := ParseDockerRunCommand(content); err == nil {
			content = parsed.GenerateComposeYAML()
		}
	}

	// Capture initial on-disk snapshot before first overwrite if no revisions recorded yet
	SnapshotExistingComposeIfEmpty(s.db, s, id)

	if err := s.SaveFile(id, filename, content); err != nil {
		return err
	}
	if files, err := storedComposeSources(s.db, id); err == nil && len(files) == 0 {
		rememberComposeSources(s.db, id, "", filename)
	}

	// Record versioned revision
	if s.db != nil {
		_, _ = RecordComposeRevision(s.db, id, filename, content, message, userID)
	}
	return nil
}

func (s *Projects) ListRevisions(id int) ([]ComposeRevision, error) {
	return ListComposeRevisions(s.db, id)
}

func (s *Projects) GetRevision(id int, revID int) (*ComposeRevision, error) {
	return GetComposeRevision(s.db, id, revID)
}

func (s *Projects) RollbackRevision(id int, revID int, userID int) (*ComposeRevision, error) {
	return RollbackComposeRevision(s, id, revID, userID)
}

func (s *Projects) GetEnvFile(id int) (string, error) {
	root, err := s.projectRoot(id, false)
	if err != nil {
		return "", err
	}
	defer root.Close()
	content, err := readProjectFile(root, ".env")
	if err == nil {
		return content, nil
	}
	if os.IsNotExist(err) {
		return "", nil // An optional .env may be absent in an accessible stack.
	}
	return "", fmt.Errorf("cannot read stack .env; ensure the project folder is mounted inside DockTun: %w", err)
}

func (s *Projects) SaveEnvFile(id int, content string) error {
	return s.SaveFile(id, ".env", content)
}
