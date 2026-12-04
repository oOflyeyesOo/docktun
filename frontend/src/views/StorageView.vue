<script setup lang="ts">
import { useClipboardFeedback } from '../composables/useClipboardFeedback'
import { ref, computed, nextTick, watch, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import {
  HardDrive,
  Trash2,
  RotateCcw,
  Sparkles,
  Layers,
  Box,
  Database,
  Search,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Info,
  Copy,
  Check,
  X,
  ChevronRight,
  ShieldAlert,
  FolderOpen,
  Folder,
  Upload,
  Download,
  FolderPlus,
  FilePlus,
  ChevronLeft,
  Save,
  FileCode,
  FileCode2,
  FileArchive,
  FileImage,
  FileText,
  Clock,
  Eye
} from 'lucide-vue-next'
import { useApi } from '../composables/useApi'

type StorageTab = 'files' | 'volumes' | 'images' | 'containers' | 'system' | 'docktun' | 'doctor'

const route = useRoute()
const { apiFetch, apiResponse } = useApi()

// Primary State
const loading = ref(true)
const refreshing = ref(false)
const lastUpdated = ref<Date | null>(null)
const overview = ref<any>(null)
const volumes = ref<any[]>([])
const images = ref<any[]>([])
const containers = ref<any[]>([])
const volumesLoading = ref(false)
const imagesLoading = ref(false)
const containersLoading = ref(false)
const volumesError = ref('')
const imagesError = ref('')
const containersError = ref('')
const activeTab = ref<StorageTab>('files')

// ---------------------------------------------------------------------------
// DOCTOR (PROXMOX LXC & PERMISSIONS DIAGNOSTICS)
// ---------------------------------------------------------------------------
const doctorReport = ref<any>(null)
const doctorLoading = ref(false)
const doctorError = ref('')
const copiedRemedyIndex = ref<number | null>(null)

async function runDoctorScan() {
  remedyClipboard.reset()
  doctorLoading.value = true
  doctorError.value = ''
  try {
    const res = await apiFetch<any>('/api/storage/doctor')
    doctorReport.value = res
  } catch (err: any) {
    doctorError.value = err.message || 'Failed to run permissions doctor scan'
  } finally {
    doctorLoading.value = false
  }
}

const remedyClipboard = useClipboardFeedback<number>(key => { copiedRemedyIndex.value = key }, message => { doctorError.value = message })
function copyRemedy(cmd: string, index: number) {
  return remedyClipboard.copy(index, cmd)
}

function formatTimestamp(ts?: string): string {
  if (!ts) return ''
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleString()
}

// ---------------------------------------------------------------------------
// 1. FILE MANAGER STATE
// ---------------------------------------------------------------------------
const storageTargets = ref<any[]>([])
const targetsLoading = ref(false)
const targetsError = ref('')
const targetSearch = ref('')
const selectedTarget = ref<any | null>(null)
const currentPath = ref('')
const filesList = ref<any[]>([])
const filesLoading = ref(false)
const filesError = ref('')
const fileSearch = ref('')

// File Editor
const activeEditorFile = ref<any | null>(null)
const editorContent = ref('')
const editorOriginalContent = ref('')
const editorLoading = ref(false)
const editorSaving = ref(false)
const confirmDiscardEditor = ref(false)
const binaryPromptFile = ref<{ file: any; sizeStr: string } | null>(null)

const editorDirty = computed(() => {
  return !!activeEditorFile.value && !editorLoading.value && editorContent.value !== editorOriginalContent.value
})

// New Item Modal
const showNewItemModal = ref(false)
const newItemName = ref('')
const newItemIsDir = ref(false)
const creatingItem = ref(false)
const newItemInputRef = ref<HTMLInputElement | null>(null)

// Upload Modal
const showUploadModal = ref(false)
const uploadFileInput = ref<HTMLInputElement | null>(null)
const selectedUploadFile = ref<File | null>(null)
const uploadDragOver = ref(false)
const uploading = ref(false)
const MAX_UPLOAD_BYTES = 64 * 1024 * 1024

const uploadTooLarge = computed(() => {
  return !!selectedUploadFile.value && selectedUploadFile.value.size > MAX_UPLOAD_BYTES
})

// ---------------------------------------------------------------------------
// 2. RESOURCE LISTS FILTER STATE
// ---------------------------------------------------------------------------
const volumeSearch = ref('')
const volumeFilter = ref<'all' | 'dangling' | 'in_use'>('all')

const imageSearch = ref('')
const imageFilter = ref<'all' | 'unused' | 'in_use' | 'dangling'>('all')

const containerSearch = ref('')
const containerFilter = ref<'all' | 'stopped' | 'running'>('all')

// Modals
const showReclaimModal = ref(false)
const reclaimLoading = ref(false)
const reclaimResults = ref<string[]>([])
const reclaimOptions = ref({
  prune_images_dangling: true,
  prune_images_all: false,
  prune_containers: false,
  prune_volumes: false,
  prune_build_cache: true
})

const reclaimPreview = ref<any>(null)
const reclaimPreviewLoading = ref(false)
const reclaimPreviewError = ref('')

const hasSelectedReclaimOptions = computed(() => {
  const o = reclaimOptions.value
  return o.prune_images_dangling || o.prune_images_all || o.prune_containers || o.prune_volumes || o.prune_build_cache
})

function formatBytesClient(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const val = (bytes / Math.pow(1024, i)).toFixed(2)
  return `${val} ${units[i]}`
}

const estimatedReclaimStr = computed(() => {
  if (!reclaimPreview.value) return overview.value?.reclaimable_str || '0 B'
  let totalBytes = 0
  if (reclaimOptions.value.prune_images_all) {
    totalBytes += reclaimPreview.value.images_reclaim_bytes || 0
  } else if (reclaimOptions.value.prune_images_dangling) {
    totalBytes += Math.round((reclaimPreview.value.images_reclaim_bytes || 0) * 0.4)
  }
  if (reclaimOptions.value.prune_containers) {
    totalBytes += reclaimPreview.value.containers_reclaim_bytes || 0
  }
  if (reclaimOptions.value.prune_volumes) {
    totalBytes += reclaimPreview.value.volumes_reclaim_bytes || 0
  }
  if (reclaimOptions.value.prune_build_cache) {
    totalBytes += reclaimPreview.value.build_cache_reclaim_bytes || 0
  }
  if (totalBytes === 0) return '0 B'
  return formatBytesClient(totalBytes)
})

async function fetchReclaimPreview() {
  reclaimPreviewLoading.value = true
  reclaimPreviewError.value = ''
  try {
    reclaimPreview.value = await apiFetch('/api/storage/reclaim-preview')
  } catch (e: any) {
    reclaimPreviewError.value = e.message || 'Could not calculate live reclaim estimate'
    console.error('Failed to load reclaim preview', e)
  } finally {
    reclaimPreviewLoading.value = false
  }
}

function openReclaimModal() {
  reclaimResults.value = []
  showReclaimModal.value = true
  fetchReclaimPreview()
}

const selectedItemInspect = ref<any | null>(null)
const inspectType = ref<'volume' | 'image' | null>(null)

function openInspect(type: 'volume' | 'image', item: any) {
  inspectType.value = type
  selectedItemInspect.value = item
}

function closeInspect() {
  selectedItemInspect.value = null
  inspectType.value = null
}

function browseInspectedVolume() {
  const volName = selectedItemInspect.value?.name
  closeInspect()
  if (volName) {
    browseTargetFromOutside('volume', volName)
  }
}

// Action loading per item
const actionLoading = ref<Record<string, boolean>>({})
const copiedKey = ref('')

// Vacuum State
const vacuumLoading = ref(false)
const vacuumStatus = ref<{ type: 'success' | 'error'; text: string } | null>(null)
const systemPruning = ref(false)
const overviewError = ref('')

// Feedback message
const toastMessage = ref<{ type: 'success' | 'error' | 'info'; text: string } | null>(null)
let toastTimer: any = null
let refreshTimer: any = null
let dirRequestSeq = 0

function showToast(text: string, type: 'success' | 'error' | 'info' = 'success') {
  if (toastTimer) clearTimeout(toastTimer)
  toastMessage.value = { type, text }
  toastTimer = setTimeout(() => {
    toastMessage.value = null
  }, 4500)
}

const storageClipboard = useClipboardFeedback<string>(key => { copiedKey.value = key ?? '' }, message => { showToast(message, 'error') })
function copyText(key: string, val: string) {
  return storageClipboard.copy(key, val)
}

// ---------------------------------------------------------------------------
// API DATA FETCHING
// ---------------------------------------------------------------------------
async function fetchOverview() {
  overviewError.value = ''
  try {
    overview.value = await apiFetch('/api/storage/overview')
  } catch (e: any) {
    overviewError.value = e.message || 'Failed to load storage overview'
    console.error('Failed to load storage overview', e)
  }
}

async function fetchVolumes() {
  volumesLoading.value = true
  volumesError.value = ''
  try {
    volumes.value = await apiFetch<any[]>('/api/storage/volumes')
  } catch (e: any) {
    volumesError.value = e.message || 'Failed to load Docker volumes'
    console.error('Failed to load volumes', e)
  } finally {
    volumesLoading.value = false
  }
}

async function fetchImages() {
  imagesLoading.value = true
  imagesError.value = ''
  try {
    images.value = await apiFetch<any[]>('/api/storage/images')
  } catch (e: any) {
    imagesError.value = e.message || 'Failed to load Docker images'
    console.error('Failed to load images', e)
  } finally {
    imagesLoading.value = false
  }
}

async function fetchContainers() {
  containersLoading.value = true
  containersError.value = ''
  try {
    containers.value = await apiFetch<any[]>('/api/storage/containers')
  } catch (e: any) {
    containersError.value = e.message || 'Failed to load container storage'
    console.error('Failed to load container storage', e)
  } finally {
    containersLoading.value = false
  }
}

async function fetchTargets() {
  targetsLoading.value = true
  targetsError.value = ''
  try {
    storageTargets.value = await apiFetch<any[]>('/api/storage/files/targets')
    if (!selectedTarget.value && storageTargets.value.length > 0) {
      const requestedType = typeof route.query.target_type === 'string' ? route.query.target_type : ''
      const requestedId = typeof route.query.target_id === 'string' ? route.query.target_id : ''
      const requestedTarget = storageTargets.value.find(t => t.type === requestedType && t.id === requestedId)
      const preferred = storageTargets.value.find(t => t.type === 'volume') || storageTargets.value[0]
      selectedTarget.value = requestedTarget || preferred
      currentPath.value = requestedTarget && typeof route.query.path === 'string' ? route.query.path : ''
    }
  } catch (e: any) {
    targetsError.value = e.message || 'Failed to load storage targets'
    console.error('Failed to load storage targets', e)
  } finally {
    targetsLoading.value = false
  }
}

async function refreshAll() {
  if (refreshTimer) {
    clearTimeout(refreshTimer)
    refreshTimer = null
  }
  refreshing.value = true
  await Promise.all([
    fetchOverview(),
    fetchReclaimPreview(),
    fetchVolumes(),
    fetchImages(),
    fetchContainers(),
    fetchTargets()
  ])
  if (selectedTarget.value) {
    await loadDirectory(currentPath.value)
  }
  if (!overviewError.value || !volumesError.value || !imagesError.value || !containersError.value) {
    lastUpdated.value = new Date()
  }
  refreshTimer = setTimeout(() => {
    refreshing.value = false
    refreshTimer = null
  }, 300)
}

function jumpToTab(tab: StorageTab, filter?: string) {
  activeTab.value = tab
  if (tab === 'volumes' && filter && (filter === 'all' || filter === 'dangling' || filter === 'in_use')) {
    volumeFilter.value = filter
  } else if (tab === 'images' && filter && (filter === 'all' || filter === 'unused' || filter === 'in_use' || filter === 'dangling')) {
    imageFilter.value = filter
  } else if (tab === 'containers' && filter && (filter === 'all' || filter === 'stopped' || filter === 'running')) {
    containerFilter.value = filter
  } else if (tab === 'doctor' && !doctorReport.value && !doctorLoading.value) {
    runDoctorScan()
  }
}

// ---------------------------------------------------------------------------
// FILE MANAGER METHODS
// ---------------------------------------------------------------------------
const filteredTargets = computed(() => {
  const q = targetSearch.value.trim().toLowerCase()
  if (!q) return storageTargets.value
  return storageTargets.value.filter(t =>
    (t.name || '').toLowerCase().includes(q) ||
    (t.description || '').toLowerCase().includes(q) ||
    (t.type || '').toLowerCase().includes(q)
  )
})

const volumeTargets = computed(() => filteredTargets.value.filter(t => t.type === 'volume'))
const containerTargets = computed(() => filteredTargets.value.filter(t => t.type === 'container'))
const hostProjectTargets = computed(() => filteredTargets.value.filter(t => t.type === 'docktun' || t.type === 'project'))

async function selectTarget(target: any) {
  selectedTarget.value = target
  currentPath.value = ''
  fileSearch.value = ''
  await loadDirectory('')
}

async function loadDirectory(path: string) {
  if (!selectedTarget.value) return
  const reqId = ++dirRequestSeq
  const targetType = selectedTarget.value.type
  const targetId = selectedTarget.value.id
  filesLoading.value = true
  filesError.value = ''
  currentPath.value = path
  try {
    const params = new URLSearchParams({
      target_type: targetType,
      target_id: targetId,
      path: path
    })
    const list = await apiFetch<any[]>(`/api/storage/files/list?${params}`)
    if (reqId !== dirRequestSeq) return
    filesList.value = Array.isArray(list) ? list : []
  } catch (e: any) {
    if (reqId !== dirRequestSeq) return
    const msg = e.message || 'Failed to list directory'
    filesError.value = msg
    showToast(msg, 'error')
    filesList.value = []
  } finally {
    if (reqId === dirRequestSeq) {
      filesLoading.value = false
    }
  }
}

function browseTargetFromOutside(type: string, id: string) {
  activeTab.value = 'files'
  targetSearch.value = ''
  const found = storageTargets.value.find(t => t.type === type && t.id === id)
  if (found) {
    selectTarget(found)
  } else {
    const placeholder = { type, id, name: id, description: `${type}: ${id}`, root_path: '/' }
    selectTarget(placeholder)
  }
}

function navigateDir(dir: any) {
  loadDirectory(dir.path)
}

function navigateUp() {
  if (!currentPath.value) return
  const parts = currentPath.value.split('/').filter(Boolean)
  parts.pop()
  loadDirectory(parts.join('/'))
}

const breadcrumbs = computed(() => {
  const list = [{ name: 'Root', path: '' }]
  if (!currentPath.value) return list
  const parts = currentPath.value.split('/').filter(Boolean)
  let accum = ''
  for (const part of parts) {
    accum = accum ? `${accum}/${part}` : part
    list.push({ name: part, path: accum })
  }
  return list
})

const filteredFiles = computed(() => {
  if (!fileSearch.value.trim()) return filesList.value
  const q = fileSearch.value.toLowerCase()
  return filesList.value.filter(f => f.name.toLowerCase().includes(q))
})

// File Type Icons
function getFileIcon(file: any) {
  if (file.is_dir) return Folder
  const ext = (file.extension || '').toLowerCase()
  if (['.yml', '.yaml', '.json', '.env', '.conf', '.toml', '.xml', '.ini'].includes(ext)) return FileCode2
  if (['.js', '.ts', '.vue', '.go', '.py', '.sh', '.bash', '.css', '.html', '.php', '.rs', '.c', '.cpp'].includes(ext)) return FileCode
  if (['.tar', '.gz', '.zip', '.rar', '.7z', '.bz2'].includes(ext)) return FileArchive
  if (['.png', '.jpg', '.jpeg', '.svg', '.gif', '.webp', '.ico'].includes(ext)) return FileImage
  return FileText
}

// Read / Edit File
async function openFile(file: any) {
  if (file.is_dir) {
    navigateDir(file)
    return
  }

  editorLoading.value = true
  confirmDiscardEditor.value = false
  activeEditorFile.value = file
  editorContent.value = ''
  editorOriginalContent.value = ''
  try {
    const params = new URLSearchParams({
      target_type: selectedTarget.value.type,
      target_id: selectedTarget.value.id,
      path: file.path
    })
    const res = await apiFetch<any>(`/api/storage/files/read?${params}`)
    if (res.is_binary) {
      activeEditorFile.value = null
      binaryPromptFile.value = { file, sizeStr: res.size_str || file.size_str || 'binary' }
      return
    }
    const content = res.content || ''
    editorContent.value = content
    editorOriginalContent.value = content
  } catch (e: any) {
    showToast(e.message || 'Failed to read file', 'error')
    activeEditorFile.value = null
  } finally {
    editorLoading.value = false
  }
}

function requestCloseEditor() {
  if (editorSaving.value) return
  if (editorDirty.value && !confirmDiscardEditor.value) {
    confirmDiscardEditor.value = true
    return
  }
  confirmDiscardEditor.value = false
  activeEditorFile.value = null
}

function confirmBinaryDownload() {
  const target = binaryPromptFile.value?.file
  binaryPromptFile.value = null
  if (target) {
    downloadStorageFile(target)
  }
}

async function saveActiveFile() {
  if (!activeEditorFile.value || !selectedTarget.value || editorLoading.value) return
  editorSaving.value = true
  try {
    await apiFetch('/api/storage/files/write', {
      method: 'POST',
      body: JSON.stringify({
        target_type: selectedTarget.value.type,
        target_id: selectedTarget.value.id,
        path: activeEditorFile.value.path,
        content: editorContent.value
      })
    })
    editorOriginalContent.value = editorContent.value
    confirmDiscardEditor.value = false
    showToast(`File "${activeEditorFile.value.name}" saved successfully`)
    activeEditorFile.value = null
    await loadDirectory(currentPath.value)
  } catch (e: any) {
    showToast(e.message || 'Failed to save file', 'error')
  } finally {
    editorSaving.value = false
  }
}

// Download File
const downloadingFile = ref<string | null>(null)

async function downloadStorageFile(file: any) {
  if (!file || !selectedTarget.value) return
  const filePath = file.path
  downloadingFile.value = filePath
  try {
    const params = new URLSearchParams({
      target_type: selectedTarget.value.type,
      target_id: selectedTarget.value.id,
      path: filePath
    })
    const res = await apiResponse(`/api/storage/files/download?${params}`)
    if (!res.ok) {
      const errText = await res.text()
      let msg = `Download failed (HTTP ${res.status})`
      try {
        const parsed = JSON.parse(errText)
        msg = parsed.error || parsed.message || msg
      } catch {}
      throw new Error(msg)
    }

    const blob = await res.blob()
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = file.name || 'download'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => window.URL.revokeObjectURL(url), 30000)
    showToast(`Downloaded ${file.name}`)
  } catch (e: any) {
    showToast(e.message || 'Failed to download file', 'error')
  } finally {
    downloadingFile.value = null
  }
}

// Upload File
function openUploadModal() {
  selectedUploadFile.value = null
  uploadDragOver.value = false
  if (uploadFileInput.value) {
    uploadFileInput.value.value = ''
  }
  showUploadModal.value = true
}

function onFileSelected(e: Event) {
  const target = e.target as HTMLInputElement
  if (target && target.files && target.files.length > 0) {
    selectedUploadFile.value = target.files[0]
  } else {
    selectedUploadFile.value = null
  }
}

function onUploadDrop(e: DragEvent) {
  uploadDragOver.value = false
  const file = e.dataTransfer?.files?.[0]
  if (file) {
    selectedUploadFile.value = file
  }
}

async function executeUpload() {
  if (!selectedUploadFile.value || !selectedTarget.value) return
  if (selectedUploadFile.value.size > MAX_UPLOAD_BYTES) {
    showToast('Files must be 64 MB or smaller', 'error')
    return
  }
  uploading.value = true
  try {
    const formData = new FormData()
    formData.append('target_type', selectedTarget.value.type)
    formData.append('target_id', selectedTarget.value.id)
    formData.append('dir_path', currentPath.value || '')
    formData.append('file', selectedUploadFile.value)

    const res = await apiResponse('/api/storage/files/upload', { method: 'POST', body: formData })

    if (!res.ok) {
      const errText = await res.text()
      let msg = `Upload failed (HTTP ${res.status})`
      try {
        const parsed = JSON.parse(errText)
        msg = parsed.error || parsed.message || msg
      } catch {}
      throw new Error(msg)
    }

    showToast(`Uploaded "${selectedUploadFile.value.name}" successfully`)
    showUploadModal.value = false
    selectedUploadFile.value = null
    if (uploadFileInput.value) {
      uploadFileInput.value.value = ''
    }
    await loadDirectory(currentPath.value)
  } catch (e: any) {
    showToast(e.message || 'Failed to upload file', 'error')
  } finally {
    uploading.value = false
  }
}

// Create Item
async function openNewItemModal(isDir: boolean) {
  newItemIsDir.value = isDir
  newItemName.value = ''
  showNewItemModal.value = true
  await nextTick()
  newItemInputRef.value?.focus()
}

async function executeCreateItem() {
  if (!newItemName.value.trim() || !selectedTarget.value) return
  creatingItem.value = true
  const trimmedName = newItemName.value.trim()
  const itemPath = currentPath.value
    ? `${currentPath.value}/${trimmedName}`
    : trimmedName

  try {
    await apiFetch('/api/storage/files/create', {
      method: 'POST',
      body: JSON.stringify({
        target_type: selectedTarget.value.type,
        target_id: selectedTarget.value.id,
        path: itemPath,
        is_dir: newItemIsDir.value
      })
    })
    showToast(`Created ${newItemIsDir.value ? 'directory' : 'file'} "${trimmedName}"`)
    showNewItemModal.value = false
    newItemName.value = ''
    await loadDirectory(currentPath.value)
  } catch (e: any) {
    showToast(e.message || 'Creation failed', 'error')
  } finally {
    creatingItem.value = false
  }
}

// ---------------------------------------------------------------------------
// PRE-DELETION INFORMATION & CONFIRMATION MODAL STATE
// ---------------------------------------------------------------------------
interface PendingDeleteInfo {
  title: string
  subtitle?: string
  targetType: 'volume' | 'volume_prune' | 'image' | 'image_prune' | 'file' | 'container_prune' | 'system_prune'
  details: { label: string; value: string; highlight?: boolean }[]
  itemsList?: { name: string; size?: string; info?: string }[]
  warning: string
  confirmButtonText: string
  onConfirm: () => Promise<void>
}

const pendingDelete = ref<PendingDeleteInfo | null>(null)
const deletingInProgress = ref(false)
const pendingDeleteError = ref('')

watch(pendingDelete, () => {
  pendingDeleteError.value = ''
})

async function executePendingDelete() {
  if (!pendingDelete.value) return
  deletingInProgress.value = true
  pendingDeleteError.value = ''
  try {
    await pendingDelete.value.onConfirm()
    pendingDelete.value = null
  } catch (e: any) {
    const msg = e.message || 'Operation failed'
    pendingDeleteError.value = msg
    showToast(msg, 'error')
  } finally {
    deletingInProgress.value = false
  }
}

// Delete Item in File Manager with full details first
function deleteStorageFile(file: any) {
  if (!selectedTarget.value) return
  pendingDelete.value = {
    title: file.is_dir ? 'Delete Directory & Contents' : 'Delete File',
    subtitle: 'Storage File Manager Deletion',
    targetType: 'file',
    details: [
      { label: 'Storage Target', value: `${selectedTarget.value.type.toUpperCase()}: ${selectedTarget.value.name}`, highlight: true },
      { label: 'File / Path', value: file.path },
      { label: 'Item Type', value: file.is_dir ? 'Directory (recursive removal)' : 'File' },
      { label: 'Size on Disk', value: file.is_dir ? 'Folder' : file.size_str }
    ],
    warning: file.is_dir
      ? 'CRITICAL: The directory and ALL nested files and subdirectories will be permanently deleted from this storage location.'
      : 'This file will be permanently deleted from storage. This operation cannot be undone.',
    confirmButtonText: file.is_dir ? 'Permanently Delete Directory' : 'Permanently Delete File',
    onConfirm: async () => {
      const params = new URLSearchParams({
        target_type: selectedTarget.value.type,
        target_id: selectedTarget.value.id,
        path: file.path
      })
      await apiFetch(`/api/storage/files/delete?${params}`, { method: 'DELETE' })
      showToast(`Deleted ${file.name}`)
      await loadDirectory(currentPath.value)
    }
  }
}

// ---------------------------------------------------------------------------
// VOLUME & IMAGE & CONTAINER PRUNE ACTIONS WITH FULL DETAILS
// ---------------------------------------------------------------------------
function deleteVolume(vol: any) {
  if (vol.in_use) {
    showToast(`Cannot delete volume "${vol.name}" because it is actively mounted by container(s): ${vol.containers.join(', ')}`, 'error')
    return
  }

  pendingDelete.value = {
    title: 'Delete Docker Volume',
    subtitle: 'Permanent Storage Removal',
    targetType: 'volume',
    details: [
      { label: 'Volume Name', value: vol.name, highlight: true },
      { label: 'Volume Classification', value: vol.is_anonymous ? 'Anonymous Hash Volume' : 'Named Persistent Volume' },
      { label: 'Size on Host', value: vol.size || 'N/A' },
      { label: 'Driver & Scope', value: `${vol.driver} • ${vol.scope}` },
      { label: 'Mountpoint on Host', value: vol.mountpoint },
      { label: 'Attached Containers', value: vol.containers?.length ? vol.containers.join(', ') : 'None (Dangling / Unmounted)' }
    ],
    warning: 'CRITICAL DATA LOSS WARNING: All database tables, user uploads, application state, and persistent records stored inside this Docker volume will be permanently erased from your hard drive.',
    confirmButtonText: 'Permanently Delete Volume',
    onConfirm: async () => {
      actionLoading.value[vol.name] = true
      try {
        await apiFetch(`/api/storage/volumes/${encodeURIComponent(vol.name)}`, { method: 'DELETE' })
        showToast(`Volume ${vol.name} deleted successfully`)
        await Promise.all([fetchVolumes(), fetchOverview(), fetchTargets()])
      } finally {
        delete actionLoading.value[vol.name]
      }
    }
  }
}

function pruneVolumes() {
  const danglingList = volumes.value.filter(v => !v.in_use)
  if (danglingList.length === 0) {
    showToast('No dangling volumes to prune. All volumes are actively attached.', 'info')
    return
  }

  pendingDelete.value = {
    title: 'Prune All Dangling Volumes',
    subtitle: 'Bulk Persistent Storage Deletion',
    targetType: 'volume_prune',
    details: [
      { label: 'Dangling Volumes Found', value: `${danglingList.length} volumes`, highlight: true },
      { label: 'Estimated Space to Reclaim', value: reclaimPreview.value?.volumes_reclaimable || overview.value?.reclaimable_str || 'Estimated from DF' }
    ],
    itemsList: danglingList.map(v => ({
      name: v.name,
      size: v.size || 'N/A',
      info: v.is_anonymous ? 'Anonymous Volume' : 'Named Volume'
    })),
    warning: 'CRITICAL WARNING: These volumes are not mounted to a running container RIGHT NOW. If they belong to stopped databases (Postgres/MySQL), Nextcloud (aio-data), or previous stack tests, ALL their data will be permanently wiped.',
    confirmButtonText: `Prune ${danglingList.length} Dangling Volumes`,
    onConfirm: async () => {
      const res: any = await apiFetch('/api/storage/volumes/prune', { method: 'POST' })
      showToast(res.output || 'Dangling volumes pruned')
      await Promise.all([fetchVolumes(), fetchOverview(), fetchTargets()])
    }
  }
}

function deleteImage(img: any, force = false) {
  pendingDelete.value = {
    title: 'Delete Docker Image',
    subtitle: 'Remove Local Image Layers',
    targetType: 'image',
    details: [
      { label: 'Repository & Tag', value: `${img.repository}:${img.tag}`, highlight: true },
      { label: 'Image ID', value: img.id.slice(0, 12) },
      { label: 'Virtual Disk Size', value: img.size },
      { label: 'In-Use Status', value: img.in_use ? `In-Use by: ${img.containers.join(', ')}` : 'Unused (Safe to remove)' },
      { label: 'Created', value: img.created_since || img.created_at }
    ],
    warning: img.in_use
      ? `WARNING: This image is actively used by running container(s): ${img.containers.join(', ')}. Force deletion will untag the image layers.`
      : 'This image will be removed from your host Docker cache. It can be re-pulled later if needed.',
    confirmButtonText: img.in_use ? 'Force Remove Image' : 'Delete Image',
    onConfirm: async () => {
      actionLoading.value[img.id] = true
      try {
        await apiFetch(`/api/storage/images/${img.id}?force=${img.in_use || force}`, { method: 'DELETE' })
        showToast('Image deleted successfully')
        await Promise.all([fetchImages(), fetchOverview()])
      } finally {
        delete actionLoading.value[img.id]
      }
    }
  }
}

function pruneImages(all = false) {
  pendingDelete.value = {
    title: all ? 'Prune All Unused Images' : 'Prune Dangling Images',
    subtitle: 'Image Storage Maintenance',
    targetType: 'image_prune',
    details: [
      { label: 'Scope', value: all ? 'All images without active running containers' : 'Only untagged (<none>:<none>) dangling layers', highlight: true },
      { label: 'Target Count', value: all ? `${overview.value?.counts?.unused_images || 0} images` : `${overview.value?.counts?.dangling_images || 0} dangling` }
    ],
    warning: all
      ? 'All downloaded images not currently used by a running container will be removed. If you start those containers later, Docker will re-download the images.'
      : 'Untagged intermediate build layers (<none>:<none>) will be safely removed.',
    confirmButtonText: all ? 'Prune All Unused Images' : 'Prune Dangling Images',
    onConfirm: async () => {
      const res: any = await apiFetch(`/api/storage/images/prune?all=${all}`, { method: 'POST' })
      showToast(res.output || 'Images pruned')
      await Promise.all([fetchImages(), fetchOverview()])
    }
  }
}

function pruneContainers() {
  const stoppedCount = overview.value?.counts?.stopped_containers ?? containers.value.filter(c => !stringsEqual(c.state, 'running')).length
  if (stoppedCount === 0) {
    showToast('No stopped containers to prune.', 'info')
    return
  }

  pendingDelete.value = {
    title: 'Prune Stopped Containers',
    subtitle: 'Container Lifecycle Maintenance',
    targetType: 'container_prune',
    details: [
      { label: 'Stopped Containers Count', value: `${stoppedCount} containers`, highlight: true }
    ],
    warning: 'All exited or stopped container instances will be removed. Their writable layer changes (not in volumes) will be deleted. Running containers are completely untouched.',
    confirmButtonText: 'Prune Stopped Containers',
    onConfirm: async () => {
      const res: any = await apiFetch('/api/storage/containers/prune', { method: 'POST' })
      showToast(res.output || 'Stopped containers pruned')
      await Promise.all([fetchContainers(), fetchOverview()])
    }
  }
}

function pruneBuildCache(all = false) {
  pendingDelete.value = {
    title: all ? 'Prune All Build Cache' : 'Prune Dangling Build Cache',
    subtitle: 'Docker Builder Cache Maintenance',
    targetType: 'image_prune',
    details: [
      { label: 'Build Cache Entries', value: `${overview.value?.counts?.build_cache_count || 0} items`, highlight: true },
      { label: 'Mode', value: all ? 'All build cache objects' : 'Dangling build steps only' }
    ],
    warning: 'Pruning build cache is completely safe and does not affect any running containers or images. Next builds will compile from scratch.',
    confirmButtonText: all ? 'Prune All Build Cache' : 'Prune Dangling Cache',
    onConfirm: async () => {
      const res: any = await apiFetch(`/api/storage/build-cache/prune?all=${all}`, { method: 'POST' })
      showToast(res.output || 'Build cache pruned')
      await Promise.all([fetchOverview(), fetchReclaimPreview()])
    }
  }
}

function pruneSystem() {
  pendingDelete.value = {
    title: 'Safe Host Resource Prune',
    subtitle: 'Dangling Images & Build Cache Cleanup',
    targetType: 'system_prune',
    details: [
      { label: 'Cleaned Resources', value: 'Dangling images (<none>) and Docker build cache', highlight: true },
      { label: 'Reclaimable Estimate', value: overview.value?.reclaimable_str || 'Estimated from DF' },
      { label: 'Protected Resources', value: 'All containers (running & stopped) and all named volumes are preserved' }
    ],
    warning: 'This prunes untagged dangling image layers and builder cache across your Docker host. Running and stopped containers, Compose stacks, and named volumes remain untouched.',
    confirmButtonText: 'Prune Images & Build Cache',
    onConfirm: async () => {
      systemPruning.value = true
      try {
        const res: any = await apiFetch('/api/docker/system/prune', { method: 'POST' })
        showToast(res.output || 'Docker host resources pruned successfully')
        await refreshAll()
      } finally {
        systemPruning.value = false
      }
    }
  }
}

async function vacuumDatabase() {
  vacuumLoading.value = true
  vacuumStatus.value = null
  try {
    const res: any = await apiFetch('/api/storage/vacuum-db', { method: 'POST' })
    const msg = res.message || 'Database vacuum completed'
    vacuumStatus.value = { type: 'success', text: msg }
    showToast(msg)
    await fetchOverview()
  } catch (e: any) {
    const errMsg = e.message || 'Vacuum failed'
    vacuumStatus.value = { type: 'error', text: `Vacuum error: ${errMsg}` }
    showToast(errMsg, 'error')
  } finally {
    vacuumLoading.value = false
  }
}

async function executeBatchReclaim() {
  if (!hasSelectedReclaimOptions.value) {
    showToast('Select at least one cleanup category first.', 'info')
    return
  }

  if (reclaimOptions.value.prune_volumes) {
    const danglingList = volumes.value.filter(v => !v.in_use)
    pendingDelete.value = {
      title: 'Smart Reclaim Confirmation (Dangling Volumes Selected)',
      subtitle: 'Batch Cleanup',
      targetType: 'volume_prune',
      details: [
        { label: 'Selected Tasks', value: 'Selected Docker resources + Dangling Volumes', highlight: true },
        { label: 'Estimated Space to Reclaim', value: estimatedReclaimStr.value },
        { label: 'Volumes to be Destroyed', value: `${danglingList.length} unmounted volumes` }
      ],
      itemsList: danglingList.map(v => ({ name: v.name, size: v.size || 'N/A', info: v.is_anonymous ? 'Anonymous' : 'Named' })),
      warning: 'CRITICAL: You have selected "Prune Dangling Volumes". Any databases or files inside unattached volumes will be permanently lost.',
      confirmButtonText: 'Proceed with Smart Reclaim',
      onConfirm: async () => {
        await runBatchReclaimInternal()
      }
    }
    return
  }

  await runBatchReclaimInternal()
}

async function runBatchReclaimInternal() {
  reclaimLoading.value = true
  reclaimResults.value = []
  try {
    const res: any = await apiFetch('/api/storage/reclaim', {
      method: 'POST',
      body: JSON.stringify(reclaimOptions.value)
    })
    reclaimResults.value = res.outputs || []
    showToast('Reclaim operation finished!')
    await refreshAll()
  } catch (e: any) {
    reclaimResults.value = ['Error during reclaim: ' + e.message]
    showToast(e.message || 'Reclaim failed', 'error')
  } finally {
    reclaimLoading.value = false
  }
}

// Filters
const filteredVolumes = computed(() => {
  return volumes.value.filter((v) => {
    if (volumeFilter.value === 'dangling' && v.in_use) return false
    if (volumeFilter.value === 'in_use' && !v.in_use) return false
    if (!volumeSearch.value.trim()) return true
    const q = volumeSearch.value.toLowerCase()
    return (
      v.name.toLowerCase().includes(q) ||
      (v.containers && v.containers.some((c: string) => c.toLowerCase().includes(q)))
    )
  })
})

const filteredImages = computed(() => {
  return images.value.filter((img) => {
    if (imageFilter.value === 'unused' && img.in_use) return false
    if (imageFilter.value === 'in_use' && !img.in_use) return false
    if (imageFilter.value === 'dangling' && !img.is_dangling) return false
    if (!imageSearch.value.trim()) return true
    const q = imageSearch.value.toLowerCase()
    return (
      img.repository.toLowerCase().includes(q) ||
      img.tag.toLowerCase().includes(q) ||
      img.id.toLowerCase().includes(q)
    )
  })
})

const filteredContainers = computed(() => {
  return containers.value.filter((c) => {
    const isRunning = stringsEqual(c.state, 'running')
    if (containerFilter.value === 'running' && !isRunning) return false
    if (containerFilter.value === 'stopped' && isRunning) return false
    if (!containerSearch.value.trim()) return true
    const q = containerSearch.value.toLowerCase()
    return (
      c.name.toLowerCase().includes(q) ||
      c.image.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q)
    )
  })
})

function stringsEqual(a: string, b: string) {
  return (a || '').toLowerCase() === (b || '').toLowerCase()
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && activeEditorFile.value) {
    e.preventDefault()
    if (!editorSaving.value && !editorLoading.value) {
      saveActiveFile()
    }
    return
  }

  if (e.key !== 'Escape') return
  if (pendingDelete.value && !deletingInProgress.value) {
    pendingDelete.value = null
  } else if (binaryPromptFile.value) {
    binaryPromptFile.value = null
  } else if (selectedItemInspect.value) {
    closeInspect()
  } else if (showNewItemModal.value && !creatingItem.value) {
    showNewItemModal.value = false
  } else if (showUploadModal.value && !uploading.value) {
    showUploadModal.value = false
  } else if (showReclaimModal.value && !reclaimLoading.value) {
    showReclaimModal.value = false
  } else if (activeEditorFile.value) {
    requestCloseEditor()
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleGlobalKeydown)
  const requestedTab = typeof route.query.tab === 'string' ? route.query.tab : ''
  const validTabs: StorageTab[] = ['files', 'volumes', 'images', 'containers', 'system', 'docktun', 'doctor']
  if (validTabs.includes(requestedTab as StorageTab)) {
    activeTab.value = requestedTab as StorageTab
    if (requestedTab === 'doctor') {
      runDoctorScan()
    }
  }
  loading.value = true
  await refreshAll()
  loading.value = false
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleGlobalKeydown)
  if (toastTimer) clearTimeout(toastTimer)
  if (refreshTimer) clearTimeout(refreshTimer)
})
</script>

<template>
  <div class="space-y-6">
    <!-- Toast Feedback -->
    <div
      v-if="toastMessage"
      :role="toastMessage.type === 'error' ? 'alert' : 'status'"
      aria-live="polite"
      class="fixed bottom-5 right-5 z-[60] max-w-md rounded-xl border px-4 py-3 shadow-lg backdrop-blur-sm text-xs font-medium flex items-center gap-2.5"
      :class="
        toastMessage.type === 'error'
          ? 'border-rose-300 bg-rose-50/95 text-rose-900'
          : toastMessage.type === 'info'
            ? 'border-indigo-300 bg-indigo-50/95 text-indigo-900'
            : 'border-emerald-300 bg-emerald-50/95 text-emerald-900'
      "
    >
      <CheckCircle2 v-if="toastMessage.type === 'success'" class="h-4 w-4 shrink-0 text-emerald-600" />
      <Info v-else-if="toastMessage.type === 'info'" class="h-4 w-4 shrink-0 text-indigo-600" />
      <AlertCircle v-else class="h-4 w-4 shrink-0 text-rose-600" />
      <span class="flex-1 leading-relaxed break-words">{{ toastMessage.text }}</span>
      <button
        type="button"
        @click="toastMessage = null"
        aria-label="Dismiss notification"
        class="p-1 rounded-md hover:bg-black/5 shrink-0 transition"
      >
        <X class="h-3.5 w-3.5" />
      </button>
    </div>

    <!-- Header Section -->
    <header class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200/80 pb-4">
      <div>
        <div class="flex items-center gap-2 flex-wrap">
          <p class="text-[11px] font-semibold uppercase tracking-wider text-indigo-600">Host &amp; Docker Infrastructure</p>
          <span class="rounded bg-slate-100 border border-slate-200/80 px-1.5 py-0.5 text-[10px] font-mono text-slate-700">File &amp; Storage Center</span>
          <span v-if="lastUpdated" class="text-[11px] text-slate-500 flex items-center gap-1">
            <Clock class="h-3 w-3" />
            <span>Updated {{ lastUpdated.toLocaleTimeString() }}</span>
          </span>
        </div>
        <h1 class="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5 mt-1">
          <HardDrive class="h-6 w-6 text-indigo-600 shrink-0" />
          <span>Storage &amp; File Manager</span>
        </h1>
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <!-- Smart Reclaim Button (Primary CTA) -->
        <button
          type="button"
          @click="openReclaimModal"
          class="cyber-btn flex items-center gap-2 font-semibold shadow-sm"
        >
          <Sparkles class="h-4 w-4 text-amber-200" />
          <span>Smart Reclaim</span>
        </button>

        <button
          type="button"
          @click="vacuumDatabase"
          :disabled="vacuumLoading"
          class="cyber-btn-secondary text-xs flex items-center gap-1.5"
          title="Vacuum SQLite Database to reclaim free pages"
        >
          <Database class="h-3.5 w-3.5 text-emerald-600" :class="vacuumLoading ? 'animate-spin' : ''" />
          <span>{{ vacuumLoading ? 'Vacuuming…' : 'Vacuum DB' }}</span>
        </button>

        <button
          type="button"
          @click="refreshAll"
          :disabled="refreshing"
          class="cyber-btn-secondary text-xs flex items-center gap-1.5"
          title="Refresh storage statistics"
        >
          <RotateCcw class="h-3.5 w-3.5" :class="refreshing ? 'animate-spin' : ''" />
          <span>{{ refreshing ? 'Refreshing…' : 'Refresh' }}</span>
        </button>
      </div>
    </header>

    <!-- Overview Error Banner -->
    <div
      v-if="overviewError"
      role="alert"
      class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center justify-between gap-3 flex-wrap"
    >
      <div class="flex items-center gap-2">
        <AlertCircle class="h-4 w-4 text-rose-600 shrink-0" />
        <span><strong>Storage overview unavailable:</strong> {{ overviewError }}</span>
      </div>
      <button
        type="button"
        @click="refreshAll"
        :disabled="refreshing"
        class="cyber-btn-secondary !min-h-0 !py-1 !px-2.5 text-xs border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
      >
        Retry
      </button>
    </div>

    <!-- Reclaimable Space Hero Banner -->
    <div class="cyber-card bg-white border-slate-200/90 relative overflow-hidden">
      <div class="absolute -right-20 -top-20 w-64 h-64 bg-indigo-500/5 rounded-full blur-3xl pointer-events-none"></div>

      <div v-if="loading && !overview" class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center animate-pulse">
        <div class="lg:col-span-7 space-y-3">
          <div class="h-3 w-44 rounded bg-slate-200"></div>
          <div class="h-9 w-36 rounded bg-slate-200"></div>
          <div class="flex flex-wrap gap-2 pt-1">
            <div class="h-7 w-32 rounded-md bg-slate-100"></div>
            <div class="h-7 w-36 rounded-md bg-slate-100"></div>
            <div class="h-7 w-32 rounded-md bg-slate-100"></div>
          </div>
        </div>
        <div class="lg:col-span-5 rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
          <div class="flex justify-between">
            <div class="h-3 w-32 rounded bg-slate-200"></div>
            <div class="h-3 w-24 rounded bg-slate-200"></div>
          </div>
          <div class="h-2 w-full rounded-full bg-slate-200"></div>
          <div class="flex justify-between">
            <div class="h-3 w-20 rounded bg-slate-200"></div>
            <div class="h-3 w-20 rounded bg-slate-200"></div>
          </div>
        </div>
      </div>

      <div v-else class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center relative">
        <!-- Reclaimable Metric & Breakdown -->
        <div class="lg:col-span-7 space-y-2.5">
          <div class="flex items-center gap-2">
            <span class="text-[10px] font-bold font-mono tracking-widest uppercase text-amber-700">
              RESOURCES &bull; RECLAIMABLE SPACE
            </span>
          </div>

          <div class="flex items-baseline gap-3">
            <span class="text-3xl sm:text-4xl font-extrabold font-mono text-amber-700 tracking-tight tabular-nums">
              {{ overview?.reclaimable_str || '0 B' }}
            </span>
            <span class="text-xs text-slate-600 font-medium">potential recovery</span>
          </div>

          <!-- Interactive Breakdown Filter Chips -->
          <div class="flex flex-wrap items-center gap-2 pt-1 text-xs font-mono">
            <button
              type="button"
              @click="jumpToTab('images', 'unused')"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 text-slate-700 hover:border-cyan-300 hover:bg-cyan-50/50 hover:text-slate-900 transition tabular-nums"
              title="View unused images"
            >
              <Layers class="h-3 w-3 text-cyan-600" />
              <span>{{ overview?.counts?.unused_images || 0 }} unused images</span>
            </button>

            <button
              type="button"
              @click="jumpToTab('containers', 'stopped')"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-slate-900 transition tabular-nums"
              title="View stopped containers"
            >
              <Box class="h-3 w-3 text-indigo-600" />
              <span>{{ overview?.counts?.stopped_containers || 0 }} stopped containers</span>
            </button>

            <button
              type="button"
              @click="jumpToTab('volumes', 'dangling')"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 text-slate-700 hover:border-amber-300 hover:bg-amber-50/50 hover:text-slate-900 transition tabular-nums"
              title="View dangling volumes"
            >
              <HardDrive class="h-3 w-3 text-amber-600" />
              <span>{{ overview?.counts?.dangling_volumes || 0 }} dangling volumes</span>
            </button>

            <button
              v-if="overview?.counts?.build_cache_count"
              type="button"
              @click="jumpToTab('system')"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 text-slate-700 hover:border-purple-300 hover:bg-purple-50/50 hover:text-slate-900 transition tabular-nums"
              title="View build cache &amp; DF"
            >
              <Sparkles class="h-3 w-3 text-purple-600" />
              <span>{{ overview?.counts?.build_cache_count }} build cache objects</span>
            </button>
          </div>
        </div>

        <!-- Host Disk Space Gauge -->
        <div class="lg:col-span-5 rounded-xl bg-slate-50 border border-slate-200/90 p-4 space-y-2.5">
          <div class="flex items-center justify-between text-xs gap-2">
            <span class="text-slate-600 font-medium">Host Filesystem Disk</span>
            <span class="font-mono text-slate-900 font-bold tabular-nums">
              {{ overview?.host_disk?.used_str || '—' }} / {{ overview?.host_disk?.total_str || '—' }}
            </span>
          </div>

          <!-- Bar -->
          <div
            role="progressbar"
            aria-label="Host filesystem disk usage"
            :aria-valuenow="Math.round(Math.min(overview?.host_disk?.percent || 0, 100))"
            aria-valuemin="0"
            aria-valuemax="100"
            class="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80"
          >
            <div
              class="h-full rounded-full transition-all duration-300"
              :class="
                (overview?.host_disk?.percent || 0) > 85
                  ? 'bg-rose-500'
                  : (overview?.host_disk?.percent || 0) > 70
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
              "
              :style="{ width: `${Math.min(overview?.host_disk?.percent || 0, 100)}%` }"
            ></div>
          </div>

          <div class="flex items-center justify-between text-[11px] font-mono text-slate-600 tabular-nums">
            <span>Free: <strong class="text-emerald-700">{{ overview?.host_disk?.free_str || '—' }}</strong></span>
            <span>Usage: <strong class="text-slate-900">{{ overview?.host_disk?.total_bytes ? `${(overview.host_disk.percent || 0).toFixed(1)}%` : '—' }}</strong></span>
          </div>
        </div>
      </div>
    </div>

    <!-- Navigation Tabs -->
    <div class="flex items-center justify-between border-b border-slate-200 pb-2">
      <div
        role="tablist"
        aria-label="Storage management sections"
        class="flex items-center gap-1 rounded-xl bg-white p-1 border border-slate-200 text-xs flex-wrap shadow-sm"
      >
        <!-- 1. File Explorer Tab (Primary) -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'files'"
          @click="activeTab = 'files'"
          class="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-semibold transition"
          :class="activeTab === 'files' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'"
        >
          <FolderOpen class="h-3.5 w-3.5" :class="activeTab === 'files' ? 'text-white' : 'text-cyan-600'" />
          <span>File Explorer</span>
          <span
            class="rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold"
            :class="activeTab === 'files' ? 'bg-white/20 text-white' : 'bg-cyan-50 text-cyan-700 border border-cyan-200/70'"
          >
            Live
          </span>
        </button>

        <!-- 2. Volumes Tab -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'volumes'"
          @click="activeTab = 'volumes'"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition"
          :class="activeTab === 'volumes' ? 'bg-indigo-600 text-white shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'"
        >
          <HardDrive class="h-3.5 w-3.5" :class="activeTab === 'volumes' ? 'text-white' : 'text-amber-600'" />
          <span>Volumes</span>
          <span
            class="rounded px-1.5 py-0.5 text-[10px] font-mono tabular-nums"
            :class="activeTab === 'volumes' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'"
          >
            {{ volumes.length }}
          </span>
        </button>

        <!-- 3. Images Tab -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'images'"
          @click="activeTab = 'images'"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition"
          :class="activeTab === 'images' ? 'bg-indigo-600 text-white shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'"
        >
          <Layers class="h-3.5 w-3.5" :class="activeTab === 'images' ? 'text-white' : 'text-cyan-600'" />
          <span>Images</span>
          <span
            class="rounded px-1.5 py-0.5 text-[10px] font-mono tabular-nums"
            :class="activeTab === 'images' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'"
          >
            {{ images.length }}
          </span>
        </button>

        <!-- 4. Containers Tab -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'containers'"
          @click="activeTab = 'containers'"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition"
          :class="activeTab === 'containers' ? 'bg-indigo-600 text-white shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'"
        >
          <Box class="h-3.5 w-3.5" :class="activeTab === 'containers' ? 'text-white' : 'text-indigo-600'" />
          <span>Containers</span>
          <span
            class="rounded px-1.5 py-0.5 text-[10px] font-mono tabular-nums"
            :class="activeTab === 'containers' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'"
          >
            {{ containers.length }}
          </span>
        </button>

        <!-- 5. Build Cache Tab -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'system'"
          @click="activeTab = 'system'"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition"
          :class="activeTab === 'system' ? 'bg-indigo-600 text-white shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'"
        >
          <Sparkles class="h-3.5 w-3.5" :class="activeTab === 'system' ? 'text-white' : 'text-purple-600'" />
          <span>Build Cache &amp; DF</span>
        </button>

        <!-- 6. DockTun App DB -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'docktun'"
          @click="activeTab = 'docktun'"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition"
          :class="activeTab === 'docktun' ? 'bg-indigo-600 text-white shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'"
        >
          <Database class="h-3.5 w-3.5" :class="activeTab === 'docktun' ? 'text-white' : 'text-emerald-600'" />
          <span>DockTun DB</span>
        </button>

        <!-- 7. Permissions & LXC Doctor -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'doctor'"
          @click="activeTab = 'doctor'; if (!doctorReport && !doctorLoading) runDoctorScan()"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition"
          :class="activeTab === 'doctor' ? 'bg-indigo-600 text-white shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'"
        >
          <ShieldAlert class="h-3.5 w-3.5" :class="activeTab === 'doctor' ? 'text-white' : 'text-rose-500'" />
          <span>Permissions Doctor</span>
          <span v-if="doctorReport?.error_count > 0" class="rounded bg-rose-500 text-white px-1.5 py-0.5 text-[10px] font-mono font-bold tabular-nums">{{ doctorReport.error_count }}</span>
          <span v-else-if="doctorReport?.warning_count > 0" class="rounded bg-amber-500 text-white px-1.5 py-0.5 text-[10px] font-mono font-bold tabular-nums">{{ doctorReport.warning_count }}</span>
          <span v-else-if="doctorReport" class="rounded bg-emerald-500 text-white px-1.5 py-0.5 text-[10px] font-mono font-bold">OK</span>
        </button>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- TAB 1: FULL FEATURED FILE EXPLORER                                    -->
    <!-- ===================================================================== -->
    <div v-if="activeTab === 'files'" class="space-y-4">
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <!-- Left Column: Storage Target Picker (Volumes, Containers, Projects, Host) -->
        <div class="lg:col-span-4 space-y-3">
          <div class="cyber-card !p-3.5 space-y-3 bg-white">
            <div class="flex items-center justify-between border-b border-slate-200 pb-2">
              <span class="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                <HardDrive class="h-3.5 w-3.5 text-indigo-600" />
                <span>Storage Target</span>
              </span>
              <span class="text-[10px] text-slate-600 font-mono tabular-nums">{{ storageTargets.length }} targets</span>
            </div>

            <p class="text-[11px] leading-relaxed text-slate-600">
              To edit a stack, select Projects Root and open its folder to find the Compose YAML.
            </p>

            <!-- Target Quick Filter -->
            <div class="relative">
              <Search class="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                v-model="targetSearch"
                type="text"
                aria-label="Filter storage targets"
                placeholder="Filter targets…"
                class="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-500 font-mono focus:outline-none focus:border-indigo-500"
              />
              <button
                v-if="targetSearch"
                type="button"
                @click="targetSearch = ''"
                aria-label="Clear target filter"
                class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
              >
                <X class="h-3.5 w-3.5" />
              </button>
            </div>

            <!-- Targets Error State -->
            <div v-if="targetsError" role="alert" class="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 space-y-2">
              <div class="flex items-start gap-2">
                <AlertCircle class="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{{ targetsError }}</span>
              </div>
              <button
                type="button"
                @click="fetchTargets"
                class="cyber-btn-secondary !min-h-0 !py-1 !px-2.5 text-[11px] border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
              >
                Retry
              </button>
            </div>

            <!-- Targets Loading State -->
            <div v-else-if="targetsLoading && storageTargets.length === 0" class="space-y-2 py-4">
              <div v-for="n in 4" :key="n" class="h-11 rounded-lg bg-slate-100 animate-pulse"></div>
            </div>

            <!-- Target Selector List -->
            <div v-else class="space-y-1 max-h-[540px] overflow-y-auto pr-1">
              <!-- Group 1: Docker Volumes -->
              <div v-if="volumeTargets.length" class="pt-1 pb-1">
                <span class="text-[10px] font-bold font-mono uppercase tracking-wider text-amber-700 px-2 block mb-1">
                  Docker Volumes ({{ volumeTargets.length }})
                </span>
                <button
                  v-for="t in volumeTargets"
                  :key="t.type + ':' + t.id"
                  type="button"
                  @click="selectTarget(t)"
                  class="w-full text-left flex items-center justify-between px-2.5 py-2 rounded-lg transition text-xs font-mono group"
                  :class="selectedTarget?.type === t.type && selectedTarget?.id === t.id ? 'bg-indigo-600 text-white shadow-sm' : 'hover:bg-slate-100 text-slate-700'"
                >
                  <div class="truncate pr-2 min-w-0">
                    <div class="font-bold truncate flex items-center gap-1.5">
                      <HardDrive class="h-3 w-3 shrink-0" :class="selectedTarget?.type === t.type && selectedTarget?.id === t.id ? 'text-white' : 'text-amber-600'" />
                      <span class="truncate">{{ t.name }}</span>
                    </div>
                    <span class="text-[10px] truncate block" :class="selectedTarget?.type === t.type && selectedTarget?.id === t.id ? 'text-indigo-100' : 'text-slate-500'">
                      {{ t.description }}
                    </span>
                  </div>
                  <ChevronRight class="h-3.5 w-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
                </button>
              </div>

              <!-- Group 2: Docker Containers -->
              <div v-if="containerTargets.length" class="pt-2 pb-1 border-t border-slate-200/70">
                <span class="text-[10px] font-bold font-mono uppercase tracking-wider text-cyan-700 px-2 block mb-1">
                  Containers Filesystem ({{ containerTargets.length }})
                </span>
                <button
                  v-for="t in containerTargets"
                  :key="t.type + ':' + t.id"
                  type="button"
                  @click="selectTarget(t)"
                  class="w-full text-left flex items-center justify-between px-2.5 py-2 rounded-lg transition text-xs font-mono group"
                  :class="selectedTarget?.type === t.type && selectedTarget?.id === t.id ? 'bg-indigo-600 text-white shadow-sm' : 'hover:bg-slate-100 text-slate-700'"
                >
                  <div class="truncate pr-2 min-w-0">
                    <div class="font-bold truncate flex items-center gap-1.5">
                      <Box class="h-3 w-3 shrink-0" :class="selectedTarget?.type === t.type && selectedTarget?.id === t.id ? 'text-white' : 'text-cyan-600'" />
                      <span class="truncate">{{ t.name }}</span>
                    </div>
                    <span class="text-[10px] truncate block" :class="selectedTarget?.type === t.type && selectedTarget?.id === t.id ? 'text-indigo-100' : 'text-slate-500'">
                      {{ t.description }}
                    </span>
                  </div>
                  <ChevronRight class="h-3.5 w-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
                </button>
              </div>

              <!-- Group 3: Host & Projects -->
              <div v-if="hostProjectTargets.length" class="pt-2 pb-1 border-t border-slate-200/70">
                <span class="text-[10px] font-bold font-mono uppercase tracking-wider text-emerald-700 px-2 block mb-1">
                  Host &amp; Project Dirs ({{ hostProjectTargets.length }})
                </span>
                <button
                  v-for="t in hostProjectTargets"
                  :key="t.type + ':' + t.id"
                  type="button"
                  @click="selectTarget(t)"
                  class="w-full text-left flex items-center justify-between px-2.5 py-2 rounded-lg transition text-xs font-mono group"
                  :class="selectedTarget?.type === t.type && selectedTarget?.id === t.id ? 'bg-indigo-600 text-white shadow-sm' : 'hover:bg-slate-100 text-slate-700'"
                >
                  <div class="truncate pr-2 min-w-0">
                    <div class="font-bold truncate flex items-center gap-1.5">
                      <Folder class="h-3 w-3 shrink-0" :class="selectedTarget?.type === t.type && selectedTarget?.id === t.id ? 'text-white' : 'text-emerald-600'" />
                      <span class="truncate">{{ t.name }}</span>
                    </div>
                    <span class="text-[10px] truncate block" :class="selectedTarget?.type === t.type && selectedTarget?.id === t.id ? 'text-indigo-100' : 'text-slate-500'">
                      {{ t.description }}
                    </span>
                  </div>
                  <ChevronRight class="h-3.5 w-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
                </button>
              </div>

              <!-- Empty Targets State -->
              <div v-if="filteredTargets.length === 0" class="py-8 text-center text-xs text-slate-500 space-y-2">
                <p>{{ targetSearch ? 'No storage targets match your filter.' : 'No browsable storage targets found.' }}</p>
                <button
                  v-if="targetSearch"
                  type="button"
                  @click="targetSearch = ''"
                  class="cyber-btn-secondary !min-h-0 !py-1 !px-2.5 text-[11px]"
                >
                  Clear filter
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Right Column: Interactive File Browser & Breadcrumbs -->
        <div class="lg:col-span-8 space-y-3">
          <div class="cyber-card !p-4 space-y-3 bg-white">
            <!-- Active Target Info & Action Toolbar -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span
                    class="rounded px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase shrink-0"
                    :class="
                      selectedTarget?.type === 'volume'
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : selectedTarget?.type === 'container'
                          ? 'bg-cyan-50 text-cyan-800 border border-cyan-200'
                          : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    "
                  >
                    {{ selectedTarget?.type || 'Target' }}
                  </span>
                  <h2 class="text-sm font-bold text-slate-900 font-mono truncate max-w-sm" :title="selectedTarget?.name">
                    {{ selectedTarget?.name || 'Select a Storage Target' }}
                  </h2>
                </div>
                <p class="text-[11px] text-slate-600 font-mono mt-0.5 truncate">{{ selectedTarget?.description || 'Choose a volume, container, or directory on the left.' }}</p>
              </div>

              <!-- File Action Buttons -->
              <div class="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  @click="openNewItemModal(false)"
                  :disabled="!selectedTarget"
                  class="cyber-btn-secondary !min-h-0 !py-1.5 !px-2.5 text-xs flex items-center gap-1.5 text-slate-800"
                  title="Create new file in current directory"
                >
                  <FilePlus class="h-3.5 w-3.5 text-indigo-600" />
                  <span>New File</span>
                </button>

                <button
                  type="button"
                  @click="openNewItemModal(true)"
                  :disabled="!selectedTarget"
                  class="cyber-btn-secondary !min-h-0 !py-1.5 !px-2.5 text-xs flex items-center gap-1.5 text-slate-800"
                  title="Create new folder in current directory"
                >
                  <FolderPlus class="h-3.5 w-3.5 text-amber-600" />
                  <span>New Folder</span>
                </button>

                <button
                  type="button"
                  @click="openUploadModal"
                  :disabled="!selectedTarget"
                  class="cyber-btn-secondary !min-h-0 !py-1.5 !px-2.5 text-xs flex items-center gap-1.5 text-cyan-800 border-cyan-200 bg-cyan-50/70 hover:bg-cyan-100/70"
                  title="Upload a file to this directory"
                >
                  <Upload class="h-3.5 w-3.5 text-cyan-700" />
                  <span>Upload</span>
                </button>

                <button
                  type="button"
                  @click="loadDirectory(currentPath)"
                  :disabled="filesLoading || !selectedTarget"
                  class="cyber-btn-secondary !min-h-0 !py-1.5 !px-2 text-xs"
                  aria-label="Refresh directory listing"
                  title="Refresh directory listing"
                >
                  <RotateCcw class="h-3.5 w-3.5" :class="filesLoading ? 'animate-spin' : ''" />
                </button>
              </div>
            </div>

            <!-- Path Breadcrumb Bar & Quick Search -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-xs font-mono">
              <!-- Breadcrumbs -->
              <div class="flex items-center gap-1.5 flex-wrap min-w-0">
                <button
                  type="button"
                  @click="navigateUp"
                  :disabled="!currentPath || !selectedTarget"
                  class="p-1 rounded bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
                  aria-label="Go up one level"
                  title="Go up one level"
                >
                  <ChevronLeft class="h-3.5 w-3.5" />
                </button>

                <nav aria-label="Directory breadcrumbs" class="flex items-center gap-1 flex-wrap">
                  <span
                    v-for="(crumb, idx) in breadcrumbs"
                    :key="crumb.path"
                    class="flex items-center gap-1"
                  >
                    <button
                      type="button"
                      @click="loadDirectory(crumb.path)"
                      :disabled="!selectedTarget"
                      class="px-1.5 py-0.5 rounded hover:bg-white hover:text-indigo-600 transition disabled:pointer-events-none"
                      :class="idx === breadcrumbs.length - 1 ? 'text-slate-900 font-bold bg-white border border-slate-200/80' : 'text-slate-600'"
                    >
                      {{ crumb.name }}
                    </button>
                    <span v-if="idx < breadcrumbs.length - 1" class="text-slate-400">/</span>
                  </span>
                </nav>
              </div>

              <!-- Filter Search Input -->
              <div class="relative w-full sm:w-52 shrink-0">
                <Search class="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  v-model="fileSearch"
                  type="text"
                  aria-label="Filter files in current directory"
                  placeholder="Filter files…"
                  class="w-full pl-8 pr-7 py-1 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-500 font-mono focus:outline-none focus:border-indigo-500"
                />
                <button
                  v-if="fileSearch"
                  type="button"
                  @click="fileSearch = ''"
                  aria-label="Clear file filter"
                  class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                >
                  <X class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <!-- File Explorer Table -->
            <div class="overflow-x-auto border border-slate-200 rounded-lg bg-white min-h-[380px]">
              <table class="w-full text-xs font-mono">
                <thead>
                  <tr class="border-b border-slate-200 bg-slate-50 text-left text-slate-600">
                    <th class="px-4 py-2.5 font-semibold uppercase tracking-wider">Name</th>
                    <th class="px-4 py-2.5 font-semibold uppercase tracking-wider">Size</th>
                    <th class="px-4 py-2.5 font-semibold uppercase tracking-wider">Modified</th>
                    <th class="px-4 py-2.5 font-semibold uppercase tracking-wider text-right">Actions</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-200/70">
                  <!-- No target selected -->
                  <tr v-if="!selectedTarget && !targetsLoading">
                    <td colspan="4" class="px-4 py-16 text-center text-slate-500 font-sans space-y-2">
                      <FolderOpen class="h-8 w-8 mx-auto text-slate-300" />
                      <p class="font-medium text-slate-700">No storage target selected</p>
                      <p class="text-xs text-slate-500">Select a Docker volume, container, or project directory from the left panel to browse files.</p>
                    </td>
                  </tr>

                  <!-- Loading state -->
                  <tr v-else-if="filesLoading">
                    <td colspan="4" class="px-4 py-16 text-center text-slate-600">
                      <RotateCcw class="h-5 w-5 animate-spin mx-auto mb-2 text-indigo-600" />
                      <span>Browsing directory…</span>
                    </td>
                  </tr>

                  <!-- Directory Error State -->
                  <tr v-else-if="filesError">
                    <td colspan="4" class="px-4 py-12 text-center font-sans">
                      <div class="max-w-md mx-auto rounded-xl border border-rose-200 bg-rose-50 p-4 space-y-2.5">
                        <AlertCircle class="h-5 w-5 text-rose-600 mx-auto" />
                        <p class="text-xs font-medium text-rose-900">{{ filesError }}</p>
                        <button
                          type="button"
                          @click="loadDirectory(currentPath)"
                          class="cyber-btn-secondary !min-h-0 !py-1 !px-3 text-xs border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
                        >
                          Retry
                        </button>
                      </div>
                    </td>
                  </tr>

                  <template v-else>
                    <!-- Up Dir Row -->
                    <tr
                      v-if="currentPath"
                      @click="navigateUp"
                      class="hover:bg-slate-50 cursor-pointer transition text-indigo-700"
                    >
                      <td colspan="4" class="px-4 py-2.5">
                        <div class="flex items-center gap-2 font-bold">
                          <Folder class="h-4 w-4 text-amber-600 shrink-0" />
                          <span>.. (Up one level)</span>
                        </div>
                      </td>
                    </tr>

                    <!-- File / Folder Rows -->
                    <tr
                      v-for="file in filteredFiles"
                      :key="file.path"
                      class="hover:bg-slate-50/80 transition-colors group"
                    >
                      <!-- Name & Icon -->
                      <td class="px-4 py-2.5">
                        <button
                          type="button"
                          @click="openFile(file)"
                          class="flex items-center gap-2 text-left font-medium hover:text-indigo-600 max-w-sm truncate"
                          :class="file.is_dir ? 'text-slate-900 font-bold' : 'text-slate-800'"
                        >
                          <component
                            :is="getFileIcon(file)"
                            class="h-4 w-4 shrink-0"
                            :class="file.is_dir ? 'text-amber-600 fill-amber-400/20' : 'text-slate-600'"
                          />
                          <span class="truncate">{{ file.name }}</span>
                        </button>
                      </td>

                      <!-- Size -->
                      <td class="px-4 py-2.5 whitespace-nowrap text-slate-600 tabular-nums">
                        {{ file.is_dir ? '—' : file.size_str }}
                      </td>

                      <!-- Modified Date -->
                      <td class="px-4 py-2.5 whitespace-nowrap text-slate-600 text-[11px] tabular-nums">
                        {{ file.mod_time || '—' }}
                      </td>

                      <!-- Actions -->
                      <td class="px-4 py-2.5 text-right whitespace-nowrap">
                        <div class="flex items-center justify-end gap-1.5">
                          <button
                            v-if="!file.is_dir"
                            type="button"
                            @click="openFile(file)"
                            class="cyber-btn-secondary !min-h-0 !px-2.5 !py-1 text-[11px] text-indigo-700"
                            title="View / Edit file"
                          >
                            Edit
                          </button>

                          <button
                            v-if="!file.is_dir"
                            type="button"
                            @click="downloadStorageFile(file)"
                            :disabled="downloadingFile === file.path"
                            class="p-1.5 rounded-md text-slate-600 hover:text-indigo-700 hover:bg-slate-100 disabled:opacity-50 transition"
                            aria-label="Download file"
                            title="Download file"
                          >
                            <RotateCcw v-if="downloadingFile === file.path" class="h-3.5 w-3.5 animate-spin text-indigo-600" />
                            <Download v-else class="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            @click="deleteStorageFile(file)"
                            class="p-1.5 rounded-md text-slate-600 hover:text-rose-700 hover:bg-rose-50 transition"
                            aria-label="Delete file or directory"
                            title="Delete file or directory"
                          >
                            <Trash2 class="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>

                    <!-- Empty directory state -->
                    <tr v-if="filteredFiles.length === 0">
                      <td colspan="4" class="px-4 py-14 text-center font-sans">
                        <div class="space-y-3">
                          <Folder class="h-8 w-8 mx-auto text-slate-300" />
                          <p class="text-xs font-medium text-slate-700">
                            {{ fileSearch ? `No files match "${fileSearch}".` : 'This directory is empty.' }}
                          </p>
                          <div class="flex items-center justify-center gap-2 flex-wrap">
                            <button
                              v-if="fileSearch"
                              type="button"
                              @click="fileSearch = ''"
                              class="cyber-btn-secondary !min-h-0 !py-1 !px-3 text-xs"
                            >
                              Clear search
                            </button>
                            <template v-else>
                              <button
                                type="button"
                                @click="openNewItemModal(false)"
                                class="cyber-btn-secondary !min-h-0 !py-1 !px-3 text-xs flex items-center gap-1"
                              >
                                <FilePlus class="h-3.5 w-3.5 text-indigo-600" />
                                <span>New File</span>
                              </button>
                              <button
                                type="button"
                                @click="openUploadModal"
                                class="cyber-btn-secondary !min-h-0 !py-1 !px-3 text-xs flex items-center gap-1"
                              >
                                <Upload class="h-3.5 w-3.5 text-cyan-600" />
                                <span>Upload File</span>
                              </button>
                            </template>
                          </div>
                        </div>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- TAB 2: VOLUMES                                                        -->
    <!-- ===================================================================== -->
    <div v-if="activeTab === 'volumes'" class="space-y-4">
      <div class="cyber-card !p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative w-52 sm:w-64">
            <Search class="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              v-model="volumeSearch"
              type="text"
              aria-label="Search volumes"
              placeholder="Search volume or container…"
              class="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-500 font-mono focus:outline-none focus:border-indigo-500"
            />
            <button
              v-if="volumeSearch"
              type="button"
              @click="volumeSearch = ''"
              aria-label="Clear volume search"
              class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>

          <select
            v-model="volumeFilter"
            aria-label="Filter volumes by status"
            class="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-slate-700 font-mono focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Volumes ({{ volumes.length }})</option>
            <option value="dangling">Dangling / Unused ({{ overview?.counts?.dangling_volumes ?? volumes.filter(v => !v.in_use).length }})</option>
            <option value="in_use">In-Use by Running Containers</option>
          </select>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            @click="pruneVolumes"
            class="cyber-btn-danger text-xs flex items-center gap-1.5 py-1.5 px-3"
            title="Remove all dangling volumes that are not attached to active containers"
          >
            <Trash2 class="h-3.5 w-3.5" />
            <span>Prune Dangling ({{ volumes.filter(v => !v.in_use).length }})</span>
          </button>
        </div>
      </div>

      <!-- Volumes Error Banner -->
      <div
        v-if="volumesError"
        role="alert"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center justify-between gap-3 flex-wrap"
      >
        <div class="flex items-center gap-2">
          <AlertCircle class="h-4 w-4 text-rose-600 shrink-0" />
          <span>{{ volumesError }}</span>
        </div>
        <button
          type="button"
          @click="fetchVolumes"
          :disabled="volumesLoading"
          class="cyber-btn-secondary !min-h-0 !py-1 !px-2.5 text-xs border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
        >
          Retry
        </button>
      </div>

      <!-- Volume Table -->
      <div class="cyber-card !p-0 overflow-hidden border border-slate-200 bg-white">
        <div class="overflow-x-auto">
          <table class="w-full text-xs font-mono">
            <thead>
              <tr class="border-b border-slate-200 bg-slate-50 text-left text-slate-600">
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Volume Name</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Status</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Size</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Driver / Scope</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Attached Containers</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200/70">
              <tr v-if="volumesLoading && volumes.length === 0">
                <td colspan="6" class="px-4 py-14 text-center text-slate-600">
                  <RotateCcw class="h-5 w-5 animate-spin mx-auto mb-2 text-indigo-600" />
                  <span>Loading Docker volumes…</span>
                </td>
              </tr>

              <template v-else>
                <tr
                  v-for="v in filteredVolumes"
                  :key="v.name"
                  class="hover:bg-slate-50/80 transition-colors"
                >
                  <td class="px-4 py-3 text-slate-800 max-w-xs truncate" :title="v.name">
                    <div class="flex items-center gap-2">
                      <span
                        v-if="v.is_anonymous"
                        class="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] uppercase shrink-0 font-semibold"
                        title="Anonymous hash volume"
                      >
                        Anon Hash
                      </span>
                      <span class="font-bold text-slate-900 truncate">{{ v.name }}</span>
                    </div>
                  </td>

                  <td class="px-4 py-3 whitespace-nowrap">
                    <span
                      class="rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
                      :class="v.in_use ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-800 border border-amber-200'"
                    >
                      {{ v.in_use ? 'In-Use' : 'Dangling (Unused)' }}
                    </span>
                  </td>

                  <td class="px-4 py-3 whitespace-nowrap text-slate-800 font-bold tabular-nums">
                    {{ v.size || 'N/A' }}
                  </td>

                  <td class="px-4 py-3 whitespace-nowrap text-slate-600 text-[11px]">
                    {{ v.driver }} &bull; {{ v.scope }}
                  </td>

                  <td class="px-4 py-3 text-slate-700">
                    <div v-if="v.containers && v.containers.length" class="flex flex-wrap gap-1">
                      <router-link
                        v-for="c in v.containers"
                        :key="c"
                        :to="'/containers?name=' + encodeURIComponent(c)"
                        class="rounded bg-slate-50 border border-slate-200 px-1.5 py-0.5 text-[10px] text-indigo-700 hover:bg-indigo-50 hover:border-indigo-300 transition"
                      >
                        {{ c }}
                      </router-link>
                    </div>
                    <span v-else class="text-slate-400 text-[11px]">—</span>
                  </td>

                  <td class="px-4 py-3 text-right whitespace-nowrap">
                    <div class="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        @click="browseTargetFromOutside('volume', v.name)"
                        class="cyber-btn-secondary !min-h-0 !px-2.5 !py-1 text-[11px] text-cyan-800 flex items-center gap-1"
                        title="Browse and edit files inside this Docker volume"
                      >
                        <FolderOpen class="h-3 w-3 text-cyan-700" />
                        <span>Browse Files</span>
                      </button>

                      <button
                        type="button"
                        @click="openInspect('volume', v)"
                        class="cyber-btn-secondary !min-h-0 !px-2.5 !py-1 text-[11px] text-slate-700"
                        title="Inspect volume details"
                      >
                        Inspect
                      </button>

                      <button
                        type="button"
                        @click="deleteVolume(v)"
                        :disabled="v.in_use || !!actionLoading[v.name]"
                        class="cyber-btn-danger !px-2.5 !py-1 text-[11px]"
                        :title="v.in_use ? 'Cannot delete volume while mounted by active containers' : 'Delete volume permanently'"
                        aria-label="Delete volume"
                      >
                        <RotateCcw v-if="actionLoading[v.name]" class="h-3 w-3 animate-spin" />
                        <Trash2 v-else class="h-3 w-3" />
                      </button>
                    </div>
                  </td>
                </tr>

                <tr v-if="filteredVolumes.length === 0">
                  <td colspan="6" class="px-4 py-14 text-center font-sans">
                    <div class="space-y-2.5">
                      <HardDrive class="h-8 w-8 mx-auto text-slate-300" />
                      <p class="text-xs font-medium text-slate-700">
                        {{ volumes.length === 0 ? 'No Docker volumes found on this host.' : 'No Docker volumes match the current filter.' }}
                      </p>
                      <button
                        v-if="volumeSearch || volumeFilter !== 'all'"
                        type="button"
                        @click="volumeSearch = ''; volumeFilter = 'all'"
                        class="cyber-btn-secondary !min-h-0 !py-1 !px-3 text-xs"
                      >
                        Reset filters
                      </button>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- TAB 3: IMAGES                                                         -->
    <!-- ===================================================================== -->
    <div v-if="activeTab === 'images'" class="space-y-4">
      <div class="cyber-card !p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative w-52 sm:w-64">
            <Search class="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              v-model="imageSearch"
              type="text"
              aria-label="Search images"
              placeholder="Search repository, tag, or ID…"
              class="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-500 font-mono focus:outline-none focus:border-indigo-500"
            />
            <button
              v-if="imageSearch"
              type="button"
              @click="imageSearch = ''"
              aria-label="Clear image search"
              class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>

          <select
            v-model="imageFilter"
            aria-label="Filter images by usage"
            class="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-slate-700 font-mono focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Images ({{ images.length }})</option>
            <option value="unused">Unused Images ({{ overview?.counts?.unused_images ?? images.filter(i => !i.in_use).length }})</option>
            <option value="dangling">Dangling &lt;none&gt; ({{ overview?.counts?.dangling_images ?? images.filter(i => i.is_dangling).length }})</option>
            <option value="in_use">In-Use Images</option>
          </select>
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            @click="pruneImages(false)"
            class="cyber-btn-secondary !min-h-0 text-xs flex items-center gap-1.5 py-1.5 px-3"
            title="Remove dangling images (<none>:<none>)"
          >
            <Trash2 class="h-3.5 w-3.5 text-amber-600" />
            <span>Prune Dangling ({{ images.filter(i => i.is_dangling).length }})</span>
          </button>

          <button
            type="button"
            @click="pruneImages(true)"
            class="cyber-btn-danger text-xs flex items-center gap-1.5 py-1.5 px-3"
            title="Remove all unused images"
          >
            <Trash2 class="h-3.5 w-3.5" />
            <span>Prune All Unused ({{ images.filter(i => !i.in_use).length }})</span>
          </button>
        </div>
      </div>

      <!-- Images Error Banner -->
      <div
        v-if="imagesError"
        role="alert"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center justify-between gap-3 flex-wrap"
      >
        <div class="flex items-center gap-2">
          <AlertCircle class="h-4 w-4 text-rose-600 shrink-0" />
          <span>{{ imagesError }}</span>
        </div>
        <button
          type="button"
          @click="fetchImages"
          :disabled="imagesLoading"
          class="cyber-btn-secondary !min-h-0 !py-1 !px-2.5 text-xs border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
        >
          Retry
        </button>
      </div>

      <!-- Images Table -->
      <div class="cyber-card !p-0 overflow-hidden border border-slate-200 bg-white">
        <div class="overflow-x-auto">
          <table class="w-full text-xs font-mono">
            <thead>
              <tr class="border-b border-slate-200 bg-slate-50 text-left text-slate-600">
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Repository:Tag</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Image ID</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Size</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Created</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Status</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">In-Use By Containers</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200/70">
              <tr v-if="imagesLoading && images.length === 0">
                <td colspan="7" class="px-4 py-14 text-center text-slate-600">
                  <RotateCcw class="h-5 w-5 animate-spin mx-auto mb-2 text-indigo-600" />
                  <span>Loading Docker images…</span>
                </td>
              </tr>

              <template v-else>
                <tr
                  v-for="img in filteredImages"
                  :key="img.id + img.repository"
                  class="hover:bg-slate-50/80 transition-colors"
                >
                  <td class="px-4 py-3 text-slate-800">
                    <div class="flex items-center gap-2">
                      <span
                        v-if="img.is_dangling"
                        class="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] uppercase shrink-0 font-semibold"
                      >
                        Dangling
                      </span>
                      <span class="font-bold text-slate-900 truncate max-w-xs" :title="`${img.repository}:${img.tag}`">
                        {{ img.repository }}:<span class="text-cyan-700">{{ img.tag }}</span>
                      </span>
                    </div>
                  </td>

                  <td class="px-4 py-3 whitespace-nowrap text-slate-600 text-[11px] tabular-nums">
                    {{ img.id.slice(0, 12) }}
                  </td>

                  <td class="px-4 py-3 whitespace-nowrap text-slate-800 font-bold tabular-nums">
                    {{ img.size }}
                  </td>

                  <td class="px-4 py-3 whitespace-nowrap text-slate-600 text-[11px]">
                    {{ img.created_since || img.created_at }}
                  </td>

                  <td class="px-4 py-3 whitespace-nowrap">
                    <span
                      class="rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
                      :class="img.in_use ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-700 border border-slate-300'"
                    >
                      {{ img.in_use ? 'In-Use' : 'Unused' }}
                    </span>
                  </td>

                  <td class="px-4 py-3 text-slate-700">
                    <div v-if="img.containers && img.containers.length" class="flex flex-wrap gap-1">
                      <router-link
                        v-for="c in img.containers"
                        :key="c"
                        :to="'/containers?name=' + encodeURIComponent(c)"
                        class="rounded bg-slate-50 border border-slate-200 px-1.5 py-0.5 text-[10px] text-indigo-700 hover:bg-indigo-50 hover:border-indigo-300 transition"
                      >
                        {{ c }}
                      </router-link>
                    </div>
                    <span v-else class="text-slate-400 text-[11px]">—</span>
                  </td>

                  <td class="px-4 py-3 text-right whitespace-nowrap">
                    <div class="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        @click="openInspect('image', img)"
                        class="cyber-btn-secondary !min-h-0 !px-2 !py-1 text-[11px] text-slate-700 flex items-center gap-1"
                        title="Inspect image details"
                      >
                        <Eye class="h-3 w-3" />
                        <span>Inspect</span>
                      </button>

                      <button
                        type="button"
                        @click="copyText(img.id, img.id)"
                        class="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition"
                        aria-label="Copy Image ID"
                        title="Copy Image ID"
                      >
                        <Check v-if="copiedKey === img.id" class="h-3.5 w-3.5 text-emerald-600" />
                        <Copy v-else class="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        @click="deleteImage(img, false)"
                        :disabled="!!actionLoading[img.id]"
                        class="cyber-btn-danger !px-2.5 !py-1 text-[11px]"
                        aria-label="Delete image"
                        title="Delete image"
                      >
                        <RotateCcw v-if="actionLoading[img.id]" class="h-3 w-3 animate-spin" />
                        <Trash2 v-else class="h-3 w-3" />
                      </button>
                    </div>
                  </td>
                </tr>

                <tr v-if="filteredImages.length === 0">
                  <td colspan="7" class="px-4 py-14 text-center font-sans">
                    <div class="space-y-2.5">
                      <Layers class="h-8 w-8 mx-auto text-slate-300" />
                      <p class="text-xs font-medium text-slate-700">
                        {{ images.length === 0 ? 'No Docker images found on this host.' : 'No Docker images match the current filter.' }}
                      </p>
                      <button
                        v-if="imageSearch || imageFilter !== 'all'"
                        type="button"
                        @click="imageSearch = ''; imageFilter = 'all'"
                        class="cyber-btn-secondary !min-h-0 !py-1 !px-3 text-xs"
                      >
                        Reset filters
                      </button>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- TAB 4: CONTAINERS STORAGE                                             -->
    <!-- ===================================================================== -->
    <div v-if="activeTab === 'containers'" class="space-y-4">
      <div class="cyber-card !p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative w-52 sm:w-64">
            <Search class="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              v-model="containerSearch"
              type="text"
              aria-label="Search containers"
              placeholder="Search container or image…"
              class="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-500 font-mono focus:outline-none focus:border-indigo-500"
            />
            <button
              v-if="containerSearch"
              type="button"
              @click="containerSearch = ''"
              aria-label="Clear container search"
              class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>

          <select
            v-model="containerFilter"
            aria-label="Filter containers by state"
            class="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-slate-700 font-mono focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Containers ({{ containers.length }})</option>
            <option value="stopped">Stopped / Exited Only ({{ overview?.counts?.stopped_containers ?? containers.filter(c => !stringsEqual(c.state, 'running')).length }})</option>
            <option value="running">Running Only</option>
          </select>
        </div>

        <button
          type="button"
          @click="pruneContainers"
          class="cyber-btn-danger text-xs flex items-center gap-1.5 py-1.5 px-3"
          title="Remove all stopped containers"
        >
          <Trash2 class="h-3.5 w-3.5" />
          <span>Prune Stopped ({{ containers.filter(c => !stringsEqual(c.state, 'running')).length }})</span>
        </button>
      </div>

      <!-- Containers Error Banner -->
      <div
        v-if="containersError"
        role="alert"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center justify-between gap-3 flex-wrap"
      >
        <div class="flex items-center gap-2">
          <AlertCircle class="h-4 w-4 text-rose-600 shrink-0" />
          <span>{{ containersError }}</span>
        </div>
        <button
          type="button"
          @click="fetchContainers"
          :disabled="containersLoading"
          class="cyber-btn-secondary !min-h-0 !py-1 !px-2.5 text-xs border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
        >
          Retry
        </button>
      </div>

      <!-- Containers Table -->
      <div class="cyber-card !p-0 overflow-hidden border border-slate-200 bg-white">
        <div class="overflow-x-auto">
          <table class="w-full text-xs font-mono">
            <thead>
              <tr class="border-b border-slate-200 bg-slate-50 text-left text-slate-600">
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Container Name</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Image</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">State</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Writable Layer (RW)</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider">Virtual RootFS</th>
                <th class="px-4 py-3 font-semibold uppercase tracking-wider text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200/70">
              <tr v-if="containersLoading && containers.length === 0">
                <td colspan="6" class="px-4 py-14 text-center text-slate-600">
                  <RotateCcw class="h-5 w-5 animate-spin mx-auto mb-2 text-indigo-600" />
                  <span>Loading container storage…</span>
                </td>
              </tr>

              <template v-else>
                <tr
                  v-for="c in filteredContainers"
                  :key="c.id"
                  class="hover:bg-slate-50/80 transition-colors"
                >
                  <td class="px-4 py-3 text-slate-800">
                    <router-link
                      :to="'/containers?id=' + encodeURIComponent(c.id)"
                      class="font-bold text-slate-900 hover:text-indigo-600 hover:underline"
                    >
                      {{ c.name }}
                    </router-link>
                  </td>

                  <td class="px-4 py-3 text-slate-600 max-w-xs truncate" :title="c.image">
                    {{ c.image }}
                  </td>

                  <td class="px-4 py-3 whitespace-nowrap">
                    <span
                      class="rounded-full px-2.5 py-0.5 text-[10px] font-semibold capitalize"
                      :class="
                        stringsEqual(c.state, 'running')
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : stringsEqual(c.state, 'paused') || stringsEqual(c.state, 'restarting')
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-slate-100 text-slate-700 border border-slate-300'
                      "
                    >
                      {{ c.state }}
                    </span>
                  </td>

                  <td class="px-4 py-3 whitespace-nowrap text-amber-700 font-bold tabular-nums">
                    {{ c.size_rw || '0 B' }}
                  </td>

                  <td class="px-4 py-3 whitespace-nowrap text-slate-700 tabular-nums">
                    {{ c.size_rootfs || '—' }}
                  </td>

                  <td class="px-4 py-3 text-right whitespace-nowrap">
                    <div class="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        @click="browseTargetFromOutside('container', c.name)"
                        class="cyber-btn-secondary !min-h-0 !px-2.5 !py-1 text-[11px] text-cyan-800 flex items-center gap-1"
                        title="Browse inside container filesystem"
                      >
                        <FolderOpen class="h-3 w-3 text-cyan-700" />
                        <span>Browse Files</span>
                      </button>

                      <router-link
                        :to="'/containers?id=' + encodeURIComponent(c.id)"
                        class="cyber-btn-secondary !min-h-0 !px-2.5 !py-1 text-[11px] text-indigo-700"
                      >
                        Control Center &rarr;
                      </router-link>
                    </div>
                  </td>
                </tr>

                <tr v-if="filteredContainers.length === 0">
                  <td colspan="6" class="px-4 py-14 text-center font-sans">
                    <div class="space-y-2.5">
                      <Box class="h-8 w-8 mx-auto text-slate-300" />
                      <p class="text-xs font-medium text-slate-700">
                        {{ containers.length === 0 ? 'No containers found on this host.' : 'No containers match the current filter.' }}
                      </p>
                      <button
                        v-if="containerSearch || containerFilter !== 'all'"
                        type="button"
                        @click="containerSearch = ''; containerFilter = 'all'"
                        class="cyber-btn-secondary !min-h-0 !py-1 !px-3 text-xs"
                      >
                        Reset filters
                      </button>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- TAB 5: SYSTEM DF & BUILD CACHE                                        -->
    <!-- ===================================================================== -->
    <div v-if="activeTab === 'system'" class="space-y-4">
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <!-- Structured Docker DF -->
        <div class="cyber-card space-y-3 bg-white">
          <div class="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <h3 class="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-2">
              <Layers class="h-4 w-4 text-cyan-600" />
              <span>Docker System Disk Usage (DF)</span>
            </h3>
          </div>

          <div class="space-y-2">
            <div v-if="overviewError" class="p-3 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-800 flex items-center justify-between gap-2">
              <span>{{ overviewError }}</span>
              <button
                type="button"
                @click="fetchOverview"
                class="cyber-btn-secondary !min-h-0 !py-1 !px-2.5 text-[11px] border-rose-300 bg-white text-rose-800"
              >
                Retry
              </button>
            </div>
            <div v-else-if="loading && !(overview?.docker_df || []).length" class="space-y-2">
              <div v-for="n in 4" :key="n" class="h-14 rounded-lg bg-slate-100 animate-pulse"></div>
            </div>
            <div v-else-if="!(overview?.docker_df || []).length" class="p-6 rounded-lg border border-dashed border-slate-200 bg-slate-50 text-center text-xs text-slate-600 space-y-2">
              <p>Docker disk usage breakdown is unavailable.</p>
              <button type="button" @click="refreshAll" class="cyber-btn-secondary !min-h-0 !py-1 !px-3 text-xs">
                Retry Scan
              </button>
            </div>
            <div
              v-for="df in (overview?.docker_df || [])"
              :key="df.type"
              class="flex items-center justify-between p-3 rounded-lg border border-slate-200 bg-slate-50 font-mono text-xs"
            >
              <div>
                <span class="text-slate-900 font-bold block">{{ df.type }}</span>
                <span class="text-slate-600 text-[11px] tabular-nums">{{ df.total_count }} total ({{ df.active_count }} active)</span>
              </div>
              <div class="text-right tabular-nums">
                <span class="text-slate-900 font-bold block">{{ df.size }}</span>
                <span class="text-amber-700 text-[11px] font-semibold">Reclaimable: {{ df.reclaimable }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Build Cache Actions -->
        <div class="cyber-card flex flex-col justify-between space-y-4 bg-white">
          <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h3 class="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-2">
                <Sparkles class="h-4 w-4 text-purple-600" />
                <span>Build Cache Maintenance</span>
              </h3>
            </div>

            <p class="text-xs text-slate-600 leading-relaxed">
              Docker caches intermediate layers created during image builds. Pruning build cache frees disk space safely without affecting running containers.
            </p>

            <div class="space-y-2">
              <div class="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono flex items-center justify-between">
                <span class="text-slate-600">Build Cache Entries:</span>
                <span class="text-purple-700 font-bold tabular-nums">{{ overview?.counts?.build_cache_count || 0 }} items</span>
              </div>
              <div class="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono flex items-center justify-between">
                <span class="text-slate-600">Reclaimable Cache:</span>
                <span class="text-amber-700 font-bold tabular-nums">{{ reclaimPreview?.build_cache_reclaimable || '—' }}</span>
              </div>
            </div>
          </div>

          <div class="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              @click="pruneBuildCache(false)"
              class="cyber-btn-secondary flex-1 text-xs py-2 flex items-center justify-center gap-1.5"
            >
              <Trash2 class="h-3.5 w-3.5 text-amber-600" />
              <span>Prune Dangling Cache</span>
            </button>
            <button
              type="button"
              @click="pruneBuildCache(true)"
              class="cyber-btn-danger flex-1 text-xs py-2 flex items-center justify-center gap-1.5"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <span>Prune All Build Cache</span>
            </button>
          </div>
        </div>

        <!-- Safe Host Resource Prune Card -->
        <div class="cyber-card space-y-3 md:col-span-2 border-amber-200 bg-white">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <h3 class="text-xs font-bold uppercase tracking-wider text-amber-800 flex items-center gap-2">
              <Trash2 class="h-4 w-4 text-amber-600" />
              <span>Safe Host Resource Prune (Dangling Images &amp; Build Cache)</span>
            </h3>

            <button
              type="button"
              @click="pruneSystem"
              :disabled="systemPruning"
              class="cyber-btn-danger text-xs flex items-center gap-1.5 py-1.5 px-3 shrink-0"
              title="Remove dangling images and build cache safely"
            >
              <RotateCcw v-if="systemPruning" class="h-3.5 w-3.5 animate-spin" />
              <Trash2 v-else class="h-3.5 w-3.5" />
              <span>{{ systemPruning ? 'Pruning Host…' : 'Prune Unused Resources' }}</span>
            </button>
          </div>

          <p class="text-xs text-slate-600 leading-relaxed">
            Quickly frees up host disk space by safely removing dangling image layers and Docker build cache. All containers (running and stopped, including WireGuard and Compose stacks) and named volumes are safely preserved.
          </p>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- TAB 6: DOCKTUN APP STORAGE & SQLITE VACUUM                            -->
    <!-- ===================================================================== -->
    <div v-if="activeTab === 'docktun'" class="space-y-4">
      <div v-if="loading && !overview" class="grid grid-cols-1 md:grid-cols-2 gap-4 animate-pulse">
        <div class="cyber-card h-64 bg-white"></div>
        <div class="cyber-card h-64 bg-white"></div>
      </div>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <!-- SQLite Database -->
        <div class="cyber-card flex flex-col justify-between space-y-4 bg-white">
          <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h3 class="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-2">
                <Database class="h-4 w-4 text-emerald-600" />
                <span>SQLite App Database</span>
              </h3>
            </div>

            <div class="space-y-2.5 text-xs font-mono">
              <div class="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <span class="text-slate-600 shrink-0">Database File Path:</span>
                <div class="flex items-center gap-1.5 min-w-0">
                  <span class="text-slate-900 truncate" :title="overview?.docktun_storage?.db_path">{{ overview?.docktun_storage?.db_path || '—' }}</span>
                  <button
                    v-if="overview?.docktun_storage?.db_path"
                    type="button"
                    @click="copyText('db_path', overview.docktun_storage.db_path)"
                    class="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 shrink-0"
                    aria-label="Copy database file path"
                    title="Copy path"
                  >
                    <Check v-if="copiedKey === 'db_path'" class="h-3.5 w-3.5 text-emerald-600" />
                    <Copy v-else class="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div class="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <span class="text-slate-600">Database Size on Disk:</span>
                <span class="text-emerald-700 font-bold tabular-nums">{{ overview?.docktun_storage?.db_size_str || '—' }}</span>
              </div>

              <div class="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <span class="text-slate-600">Audit Trail Records:</span>
                <span class="text-indigo-700 font-bold tabular-nums">{{ overview?.docktun_storage?.audit_count ?? '—' }} records</span>
              </div>
            </div>

            <div
              v-if="vacuumStatus"
              :role="vacuumStatus.type === 'error' ? 'alert' : 'status'"
              class="p-3 rounded-lg border text-xs font-mono"
              :class="vacuumStatus.type === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'"
            >
              {{ vacuumStatus.text }}
            </div>
          </div>

          <div class="pt-3 border-t border-slate-200">
            <button
              type="button"
              @click="vacuumDatabase"
              :disabled="vacuumLoading"
              class="cyber-btn w-full text-xs py-2.5 flex items-center justify-center gap-2"
            >
              <RotateCcw v-if="vacuumLoading" class="h-3.5 w-3.5 animate-spin" />
              <Database v-else class="h-3.5 w-3.5" />
              <span>{{ vacuumLoading ? 'Vacuuming Database…' : 'Vacuum SQLite Database (Reclaim Pages)' }}</span>
            </button>
          </div>
        </div>

        <!-- Backups & Cloudflare -->
        <div class="cyber-card flex flex-col justify-between space-y-4 bg-white">
          <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h3 class="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-2">
                <FolderOpen class="h-4 w-4 text-cyan-600" />
                <span>Tunnel Backups &amp; Configs</span>
              </h3>
            </div>

            <p class="text-xs text-slate-600 leading-relaxed">
              DockTun automatically creates timestamped YAML backups every time a Cloudflare ingress route is modified.
            </p>

            <div class="space-y-2.5 text-xs font-mono">
              <div class="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <span class="text-slate-600">Total Backups Count:</span>
                <span class="text-cyan-700 font-bold tabular-nums">{{ overview?.docktun_storage?.backups_count ?? 0 }} files</span>
              </div>

              <div class="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <span class="text-slate-600">Total Backups Disk Size:</span>
                <span class="text-slate-900 font-bold tabular-nums">{{ overview?.docktun_storage?.backups_str || '0 B' }}</span>
              </div>
            </div>
          </div>

          <div class="pt-3 border-t border-slate-200">
            <router-link
              to="/access?tab=cloudflare&sub=backups"
              class="cyber-btn-secondary w-full text-center text-xs flex items-center justify-center gap-1.5 py-2"
            >
              <span>Manage Backups in Remote Access &rarr;</span>
            </router-link>
          </div>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- TAB 7: PERMISSIONS & PROXMOX LXC DOCTOR                               -->
    <!-- ===================================================================== -->
    <div v-if="activeTab === 'doctor'" class="space-y-4">
      <div class="cyber-card space-y-4 bg-white">
        <div class="flex items-center justify-between border-b border-slate-200 pb-3 flex-wrap gap-3">
          <div class="flex items-center gap-2.5">
            <div
              class="p-2 rounded-lg"
              :class="
                !doctorReport
                  ? 'bg-indigo-50 text-indigo-600'
                  : doctorReport.healthy
                    ? 'bg-emerald-50 text-emerald-600'
                    : doctorReport.error_count > 0
                      ? 'bg-rose-50 text-rose-600'
                      : 'bg-amber-50 text-amber-600'
              "
            >
              <ShieldAlert class="h-5 w-5" />
            </div>
            <div>
              <h3 class="text-sm font-bold text-slate-900 font-mono flex items-center gap-2 flex-wrap">
                <span>Proxmox LXC Mount &amp; Permission Doctor</span>
                <span v-if="doctorReport?.is_lxc_container" class="rounded bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] text-indigo-700 font-sans font-semibold">
                  Proxmox LXC
                </span>
              </h3>
              <p class="text-xs text-slate-600 mt-0.5">
                Detects unprivileged LXC UID/GID ownership conflicts, read-only bind mounts, and database permissions.
                <span v-if="doctorReport?.timestamp" class="text-slate-500">
                  &bull; Last scanned {{ formatTimestamp(doctorReport.timestamp) }}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            @click="runDoctorScan"
            :disabled="doctorLoading"
            class="cyber-btn text-xs flex items-center gap-2 !py-1.5 !px-3"
          >
            <RotateCcw class="h-3.5 w-3.5" :class="doctorLoading ? 'animate-spin' : ''" />
            <span>{{ doctorLoading ? 'Scanning Storage…' : 'Run Diagnostics' }}</span>
          </button>
        </div>

        <div v-if="doctorError" role="alert" class="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs font-mono flex items-center justify-between gap-3 flex-wrap">
          <div class="flex items-center gap-2">
            <AlertCircle class="h-4 w-4 text-rose-600 shrink-0" />
            <span>{{ doctorError }}</span>
          </div>
          <button
            type="button"
            @click="runDoctorScan"
            :disabled="doctorLoading"
            class="cyber-btn-secondary !min-h-0 !py-1 !px-2.5 text-xs border-rose-300 bg-white text-rose-800 hover:bg-rose-100 font-sans"
          >
            Retry Scan
          </button>
        </div>

        <div v-if="doctorLoading && !doctorReport" class="py-14 text-center text-slate-600 space-y-2">
          <RotateCcw class="h-6 w-6 animate-spin mx-auto text-indigo-600" />
          <p class="text-xs font-mono">Running Proxmox LXC storage &amp; permission diagnostics…</p>
        </div>

        <div v-else-if="doctorReport" class="space-y-4">
          <!-- Overview Metrics -->
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div class="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between">
              <span class="text-xs text-slate-600">Health Status</span>
              <span
                class="text-xs font-bold px-2 py-0.5 rounded"
                :class="doctorReport.healthy ? 'bg-emerald-100 text-emerald-800' : doctorReport.error_count > 0 ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'"
              >
                {{ doctorReport.healthy ? 'HEALTHY' : 'ISSUES DETECTED' }}
              </span>
            </div>
            <div class="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between">
              <span class="text-xs text-slate-600">Checks Performed</span>
              <span class="text-xs font-bold font-mono text-slate-900 tabular-nums">{{ doctorReport.checks_run }}</span>
            </div>
            <div class="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between">
              <span class="text-xs text-slate-600">Errors</span>
              <span class="text-xs font-bold font-mono tabular-nums" :class="doctorReport.error_count > 0 ? 'text-rose-700 font-extrabold' : 'text-slate-900'">
                {{ doctorReport.error_count }}
              </span>
            </div>
            <div class="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between">
              <span class="text-xs text-slate-600">Warnings</span>
              <span class="text-xs font-bold font-mono tabular-nums" :class="doctorReport.warning_count > 0 ? 'text-amber-700 font-extrabold' : 'text-slate-900'">
                {{ doctorReport.warning_count }}
              </span>
            </div>
          </div>

          <!-- Summary Message -->
          <div
            class="p-3 rounded-lg border text-xs leading-relaxed font-mono"
            :class="doctorReport.healthy ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900' : doctorReport.error_count > 0 ? 'border-rose-200 bg-rose-50/70 text-rose-900' : 'border-amber-200 bg-amber-50/70 text-amber-900'"
          >
            {{ doctorReport.summary }}
          </div>

          <!-- LXC Explanation banner if LXC or Warnings/Errors -->
          <div v-if="doctorReport.is_lxc_container || doctorReport.warning_count > 0 || doctorReport.error_count > 0" class="p-3 rounded-lg border border-indigo-200 bg-indigo-50/50 text-xs space-y-1.5 text-slate-700">
            <div class="font-semibold text-indigo-950 flex items-center gap-1.5">
              <Info class="h-4 w-4 text-indigo-600 shrink-0" />
              <span>Proxmox Unprivileged Container Storage Context</span>
            </div>
            <p class="text-slate-700 leading-relaxed">
              In Proxmox VE unprivileged LXC containers, container <code class="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">root (UID 0)</code> is mapped to host <code class="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">UID 100000</code>. Bind mounted host folders owned by host root appear inside the container as <code class="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">nobody:nogroup (65534:65534)</code>, which denies write permissions unless corrected on the Proxmox host.
            </p>
          </div>

          <!-- Remediation Commands Box -->
          <div v-if="doctorReport.remediations?.length > 0" class="space-y-2">
            <h4 class="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <Sparkles class="h-3.5 w-3.5 text-amber-600" />
              <span>Recommended Fixes (Run on Proxmox VE Host)</span>
            </h4>
            <div class="space-y-2">
              <div
                v-for="(rem, idx) in doctorReport.remediations"
                :key="idx"
                class="p-3 rounded-lg border border-slate-700 bg-slate-900 text-slate-100 font-mono text-xs flex items-start sm:items-center justify-between gap-3"
              >
                <div class="min-w-0 flex-1 overflow-x-auto">
                  <div class="text-[11px] text-slate-300 mb-1 font-sans">{{ rem.description }}</div>
                  <code class="text-amber-300 font-semibold break-all selection:bg-indigo-600">{{ rem.command }}</code>
                </div>
                <button
                  type="button"
                  @click="copyRemedy(rem.command, idx)"
                  class="cyber-btn-secondary !min-h-0 !bg-slate-800 hover:!bg-slate-700 !text-slate-100 !border-slate-600 !py-1.5 !px-2.5 shrink-0 text-xs flex items-center gap-1"
                >
                  <Check v-if="copiedRemedyIndex === idx" class="h-3.5 w-3.5 text-emerald-400" />
                  <Copy v-else class="h-3.5 w-3.5" />
                  <span>{{ copiedRemedyIndex === idx ? 'Copied' : 'Copy' }}</span>
                </button>
              </div>
            </div>
          </div>

          <!-- Storage Target Inspection Table -->
          <div class="space-y-2 pt-2 border-t border-slate-200">
            <h4 class="text-xs font-bold uppercase tracking-wider text-slate-800">
              Storage Inspection Findings ({{ doctorReport.checks?.length || 0 }})
            </h4>

            <div class="border border-slate-200 rounded-lg overflow-x-auto bg-white">
              <table class="w-full text-left text-xs font-mono">
                <thead class="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px]">
                  <tr>
                    <th class="p-2.5">Status</th>
                    <th class="p-2.5">Category</th>
                    <th class="p-2.5">Target &amp; Path</th>
                    <th class="p-2.5">Ownership (UID:GID)</th>
                    <th class="p-2.5 text-center">Read / Write</th>
                    <th class="p-2.5">Diagnostics</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr v-if="!(doctorReport.checks || []).length">
                    <td colspan="6" class="p-8 text-center text-slate-500 font-sans">
                      No storage targets were inspected in this scan.
                    </td>
                  </tr>

                  <tr v-for="(chk, i) in doctorReport.checks" :key="i" class="hover:bg-slate-50/70 transition">
                    <td class="p-2.5 align-top whitespace-nowrap">
                      <span v-if="chk.status === 'ok'" class="inline-flex items-center gap-1 text-emerald-700 font-bold">
                        <CheckCircle2 class="h-4 w-4" /> OK
                      </span>
                      <span v-else-if="chk.status === 'warning'" class="inline-flex items-center gap-1 text-amber-700 font-bold">
                        <AlertTriangle class="h-4 w-4" /> WARN
                      </span>
                      <span v-else class="inline-flex items-center gap-1 text-rose-700 font-bold">
                        <AlertCircle class="h-4 w-4" /> ERROR
                      </span>
                    </td>
                    <td class="p-2.5 align-top">
                      <span
                        class="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                        :class="chk.category === 'database' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : chk.category === 'cloudflared' ? 'bg-cyan-50 text-cyan-800 border border-cyan-200' : chk.category === 'mount' ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-indigo-50 text-indigo-800 border border-indigo-200'"
                      >
                        {{ chk.category }}
                      </span>
                    </td>
                    <td class="p-2.5 align-top">
                      <div class="font-bold text-slate-900">{{ chk.name }}</div>
                      <div class="text-[11px] text-slate-600 break-all select-all">{{ chk.path }}</div>
                    </td>
                    <td class="p-2.5 align-top whitespace-nowrap">
                      <span :class="chk.uid === 65534 || chk.gid === 65534 ? 'text-rose-700 font-bold bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200' : 'text-slate-800'">
                        {{ chk.owner || 'system' }}
                      </span>
                      <div class="text-[10px] text-slate-500 mt-0.5">{{ chk.permissions }}</div>
                    </td>
                    <td class="p-2.5 align-top text-center whitespace-nowrap">
                      <span class="inline-flex items-center gap-1">
                        <span :class="chk.readable ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'">{{ chk.readable ? 'R' : '-R' }}</span>
                        <span class="text-slate-400">/</span>
                        <span :class="chk.writable ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'">{{ chk.writable ? 'W' : '-W' }}</span>
                      </span>
                    </td>
                    <td class="p-2.5 align-top text-[11px]">
                      <div class="text-slate-800 leading-relaxed">{{ chk.message }}</div>
                      <div v-if="chk.remediation" class="mt-1 text-slate-600 font-mono text-[10px]">
                        Fix: <code class="bg-slate-100 text-slate-900 px-1 py-0.5 rounded border border-slate-200 break-all">{{ chk.remediation }}</code>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div v-else-if="!doctorError" class="py-12 text-center text-slate-600 space-y-3">
          <ShieldAlert class="h-8 w-8 mx-auto text-slate-300" />
          <p class="text-xs">Run a scan to inspect bind mounts, container permissions, and database write access.</p>
          <button type="button" @click="runDoctorScan" class="cyber-btn text-xs">
            Run Diagnostics
          </button>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- MODAL: BUILT-IN FILE VIEWER & CODE EDITOR                             -->
    <!-- ===================================================================== -->
    <div
      v-if="activeEditorFile"
      role="dialog"
      aria-modal="true"
      aria-label="File editor"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-5"
      @click.self="requestCloseEditor"
    >
      <div class="cyber-card max-w-4xl w-full h-[85vh] flex flex-col p-4 sm:p-5 space-y-3 border-indigo-200 bg-white shadow-xl">
        <!-- Editor Header -->
        <div class="flex items-center justify-between border-b border-slate-200 pb-3 shrink-0 gap-3 flex-wrap">
          <div class="flex items-center gap-2.5 min-w-0 pr-2">
            <FileCode class="h-5 w-5 text-indigo-600 shrink-0" />
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h3 class="text-sm font-bold text-slate-900 font-mono truncate">
                  {{ activeEditorFile.name }}
                </h3>
                <span
                  v-if="editorDirty"
                  class="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 shrink-0"
                >
                  Unsaved changes
                </span>
              </div>
              <p class="text-[11px] text-slate-600 font-mono truncate">
                {{ selectedTarget?.name }} : {{ activeEditorFile.path }} ({{ activeEditorFile.size_str }})
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              @click="downloadStorageFile(activeEditorFile)"
              :disabled="downloadingFile === activeEditorFile.path"
              class="cyber-btn-secondary !min-h-0 !py-1.5 !px-2.5 text-xs flex items-center gap-1 text-slate-700"
              title="Download file"
            >
              <RotateCcw v-if="downloadingFile === activeEditorFile.path" class="h-3.5 w-3.5 animate-spin text-indigo-600" />
              <Download v-else class="h-3.5 w-3.5" />
              <span>{{ downloadingFile === activeEditorFile.path ? 'Downloading…' : 'Download' }}</span>
            </button>

            <button
              type="button"
              @click="saveActiveFile"
              :disabled="editorSaving || editorLoading"
              class="cyber-btn !min-h-0 !py-1.5 !px-3 text-xs flex items-center gap-1.5 font-semibold"
              title="Save file (Ctrl+S)"
            >
              <RotateCcw v-if="editorSaving" class="h-3.5 w-3.5 animate-spin" />
              <Save v-else class="h-3.5 w-3.5" />
              <span>{{ editorSaving ? 'Saving…' : 'Save File' }}</span>
            </button>

            <button
              type="button"
              @click="requestCloseEditor"
              :disabled="editorSaving"
              aria-label="Close editor"
              class="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- Unsaved Changes Discard Confirmation -->
        <div
          v-if="confirmDiscardEditor"
          class="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center justify-between gap-2 flex-wrap shrink-0"
        >
          <span>You have unsaved edits. Discard changes and close?</span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              @click="confirmDiscardEditor = false"
              class="cyber-btn-secondary !min-h-0 !py-1 !px-2.5 text-[11px]"
            >
              Keep Editing
            </button>
            <button
              type="button"
              @click="confirmDiscardEditor = false; activeEditorFile = null"
              class="cyber-btn-danger !py-1 !px-2.5 text-[11px]"
            >
              Discard Changes
            </button>
          </div>
        </div>

        <!-- Editor Code Textarea -->
        <div class="flex-1 min-h-0 relative rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
          <div v-if="editorLoading" class="w-full h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-600 font-mono">
            <RotateCcw class="h-5 w-5 animate-spin text-indigo-600" />
            <span>Loading file contents…</span>
          </div>
          <textarea
            v-else
            v-model="editorContent"
            spellcheck="false"
            aria-label="File contents editor"
            class="w-full h-full p-4 font-mono text-xs bg-slate-50 text-slate-900 resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500/30 leading-relaxed selection:bg-indigo-200/70"
          ></textarea>
        </div>

        <!-- Editor Footer -->
        <div class="flex items-center justify-between text-[11px] font-mono text-slate-600 shrink-0 pt-1 flex-wrap gap-2">
          <span>Target: {{ selectedTarget?.type }} / {{ selectedTarget?.name }} &bull; Ctrl/Cmd+S to save</span>
          <span class="tabular-nums">{{ editorContent.split('\n').length }} lines &bull; {{ editorContent.length }} characters</span>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- MODAL: BINARY FILE DOWNLOAD PROMPT                                    -->
    <!-- ===================================================================== -->
    <div
      v-if="binaryPromptFile"
      role="dialog"
      aria-modal="true"
      aria-label="Binary file download prompt"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      @click.self="binaryPromptFile = null"
    >
      <div class="cyber-card max-w-md w-full p-5 space-y-4 bg-white shadow-xl">
        <div class="flex items-center justify-between border-b border-slate-200 pb-3">
          <div class="flex items-center gap-2">
            <FileArchive class="h-5 w-5 text-indigo-600" />
            <h3 class="text-sm font-bold text-slate-900 font-mono">Binary File Detected</h3>
          </div>
          <button type="button" @click="binaryPromptFile = null" aria-label="Close" class="text-slate-600 hover:text-slate-900">
            <X class="h-4 w-4" />
          </button>
        </div>

        <p class="text-xs text-slate-700 leading-relaxed">
          <code class="font-mono font-semibold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded">{{ binaryPromptFile.file.name }}</code>
          ({{ binaryPromptFile.sizeStr }}) is a binary file and cannot be edited directly in the browser. Would you like to download it instead?
        </p>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
          <button type="button" @click="binaryPromptFile = null" class="cyber-btn-secondary text-xs">
            Cancel
          </button>
          <button
            type="button"
            @click="confirmBinaryDownload"
            class="cyber-btn text-xs flex items-center gap-1.5"
          >
            <Download class="h-3.5 w-3.5" />
            <span>Download File</span>
          </button>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- MODAL: NEW FILE / FOLDER                                              -->
    <!-- ===================================================================== -->
    <div
      v-if="showNewItemModal"
      role="dialog"
      aria-modal="true"
      aria-label="Create new file or directory"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      @click.self="!creatingItem && (showNewItemModal = false)"
    >
      <div class="cyber-card max-w-md w-full p-5 space-y-4 bg-white shadow-xl">
        <div class="flex items-center justify-between border-b border-slate-200 pb-3">
          <div class="flex items-center gap-2">
            <component :is="newItemIsDir ? FolderPlus : FilePlus" class="h-5 w-5 text-indigo-600" />
            <h3 class="text-sm font-bold text-slate-900 font-mono">
              Create New {{ newItemIsDir ? 'Directory' : 'File' }}
            </h3>
          </div>
          <button type="button" @click="showNewItemModal = false" :disabled="creatingItem" aria-label="Close" class="text-slate-600 hover:text-slate-900">
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="space-y-3 text-xs font-mono">
          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 break-all">
            <span>Location: </span>
            <span class="text-slate-900 font-semibold">{{ selectedTarget?.name }}/{{ currentPath || '(root)' }}</span>
          </div>

          <div class="space-y-1.5">
            <label for="new-item-name-input" class="text-[11px] text-slate-700 font-semibold block">
              {{ newItemIsDir ? 'Folder Name' : 'File Name (e.g. config.json, script.sh)' }}
            </label>
            <input
              id="new-item-name-input"
              ref="newItemInputRef"
              v-model="newItemName"
              @keydown.enter="executeCreateItem"
              type="text"
              :placeholder="newItemIsDir ? 'my-folder' : 'config.yml'"
              class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 font-mono text-xs"
            />
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
          <button type="button" @click="showNewItemModal = false" :disabled="creatingItem" class="cyber-btn-secondary text-xs">
            Cancel
          </button>
          <button
            type="button"
            @click="executeCreateItem"
            :disabled="creatingItem || !newItemName.trim()"
            class="cyber-btn text-xs font-semibold"
          >
            {{ creatingItem ? 'Creating…' : 'Create' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- MODAL: UPLOAD FILE                                                    -->
    <!-- ===================================================================== -->
    <div
      v-if="showUploadModal"
      role="dialog"
      aria-modal="true"
      aria-label="Upload file to storage"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      @click.self="!uploading && (showUploadModal = false)"
    >
      <div class="cyber-card max-w-md w-full p-5 space-y-4 bg-white shadow-xl">
        <div class="flex items-center justify-between border-b border-slate-200 pb-3">
          <div class="flex items-center gap-2">
            <Upload class="h-5 w-5 text-cyan-600" />
            <h3 class="text-sm font-bold text-slate-900 font-mono">
              Upload File to Storage
            </h3>
          </div>
          <button type="button" @click="showUploadModal = false" :disabled="uploading" aria-label="Close" class="text-slate-600 hover:text-slate-900">
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="space-y-3 text-xs font-mono">
          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 break-all">
            <span>Destination: </span>
            <span class="text-slate-900 font-semibold">{{ selectedTarget?.name }}/{{ currentPath || '(root)' }}</span>
          </div>

          <div
            @dragover.prevent="uploadDragOver = true"
            @dragleave.prevent="uploadDragOver = false"
            @drop.prevent="onUploadDrop"
            class="rounded-xl border-2 border-dashed p-4 space-y-2 transition"
            :class="uploadDragOver ? 'border-indigo-500 bg-indigo-50/60' : 'border-slate-300 bg-slate-50/70'"
          >
            <label for="storage-upload-input" class="text-[11px] text-slate-700 font-semibold block">
              Select or drop a file (max 64 MB)
            </label>
            <input
              id="storage-upload-input"
              ref="uploadFileInput"
              type="file"
              @change="onFileSelected"
              class="w-full text-xs text-slate-700 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-600 file:text-white hover:file:bg-indigo-700 cursor-pointer"
            />
          </div>

          <div
            v-if="selectedUploadFile"
            class="p-2.5 rounded-lg border text-[11px] flex items-center justify-between gap-2"
            :class="uploadTooLarge ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'"
          >
            <span class="truncate">
              {{ uploadTooLarge ? 'File exceeds 64 MB limit:' : 'Ready:' }}
              <strong>{{ selectedUploadFile.name }}</strong>
            </span>
            <span class="shrink-0 font-bold tabular-nums">{{ formatBytesClient(selectedUploadFile.size) }}</span>
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
          <button type="button" @click="showUploadModal = false" :disabled="uploading" class="cyber-btn-secondary text-xs">
            Cancel
          </button>
          <button
            type="button"
            @click="executeUpload"
            :disabled="uploading || !selectedUploadFile || uploadTooLarge"
            class="cyber-btn text-xs font-semibold flex items-center gap-1.5"
          >
            <RotateCcw v-if="uploading" class="h-3.5 w-3.5 animate-spin" />
            <Upload v-else class="h-3.5 w-3.5" />
            <span>{{ uploading ? 'Uploading…' : 'Start Upload' }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- MODAL: SMART RECLAIM                                                  -->
    <!-- ===================================================================== -->
    <div
      v-if="showReclaimModal"
      role="dialog"
      aria-modal="true"
      aria-label="Smart Disk Reclaim"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      @click.self="!reclaimLoading && (showReclaimModal = false)"
    >
      <div class="cyber-card max-w-lg w-full max-h-[90vh] overflow-y-auto border-slate-200 bg-white p-5 space-y-4 shadow-xl">
        <div class="flex items-center justify-between border-b border-slate-200 pb-3">
          <div class="flex items-center gap-2">
            <Sparkles class="h-5 w-5 text-amber-600" />
            <div>
              <h3 class="text-sm font-bold text-slate-900 font-mono">Smart Disk Reclaim</h3>
              <p class="text-[11px] text-slate-600">Select resources to safely clean up</p>
            </div>
          </div>
          <button type="button" @click="showReclaimModal = false" :disabled="reclaimLoading" aria-label="Close" class="text-slate-600 hover:text-slate-900">
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Space Reclamation Live Preview Banner -->
        <div class="p-3 rounded-lg border border-indigo-200 bg-indigo-50/70 space-y-1.5 font-mono">
          <div class="flex items-center justify-between text-xs gap-2">
            <span class="text-indigo-950 font-bold flex items-center gap-1.5">
              <Sparkles class="h-3.5 w-3.5 text-indigo-600" />
              <span>Estimated Space Reclamation:</span>
            </span>
            <span class="text-sm font-bold text-indigo-700 tabular-nums">
              {{ reclaimPreviewLoading ? 'Calculating…' : estimatedReclaimStr }}
            </span>
          </div>
          <div v-if="reclaimPreviewError" class="text-[11px] text-amber-800 font-sans">
            {{ reclaimPreviewError }}
          </div>
          <div class="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-700">
            <span v-if="reclaimOptions.prune_images_dangling || reclaimOptions.prune_images_all" class="px-1.5 py-0.5 rounded bg-white border border-indigo-200 text-indigo-800">
              Images: {{ reclaimPreview?.images_reclaimable || '0 B' }}
            </span>
            <span v-if="reclaimOptions.prune_build_cache" class="px-1.5 py-0.5 rounded bg-white border border-indigo-200 text-indigo-800">
              Build Cache: {{ reclaimPreview?.build_cache_reclaimable || '0 B' }}
            </span>
            <span v-if="reclaimOptions.prune_containers" class="px-1.5 py-0.5 rounded bg-white border border-indigo-200 text-indigo-800">
              Containers: {{ reclaimPreview?.containers_reclaimable || '0 B' }}
            </span>
            <span v-if="reclaimOptions.prune_volumes" class="px-1.5 py-0.5 rounded bg-white border border-amber-300 text-amber-800 font-semibold">
              Volumes: {{ reclaimPreview?.volumes_reclaimable || '0 B' }}
            </span>
          </div>
        </div>

        <div class="space-y-2.5 text-xs">
          <!-- Option 1: Dangling Images -->
          <label
            class="flex items-start gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100/70 cursor-pointer transition"
            :class="reclaimOptions.prune_images_all ? 'opacity-60' : ''"
          >
            <input type="checkbox" v-model="reclaimOptions.prune_images_dangling" :disabled="reclaimOptions.prune_images_all" class="mt-0.5 rounded" />
            <div class="flex-1">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-slate-900 block">Prune Dangling Images (&lt;none&gt;)</span>
                <span class="text-[10px] font-mono text-indigo-700 font-semibold tabular-nums">~{{ reclaimPreview?.images_reclaimable || 'Estimated' }}</span>
              </div>
              <span class="text-slate-600 text-[11px]">
                {{ reclaimOptions.prune_images_all ? 'Included automatically when "Prune All Unused Images" is selected.' : 'Removes untagged image layers left over from builds. Completely safe.' }}
              </span>
            </div>
          </label>

          <!-- Option 2: All Unused Images -->
          <label class="flex items-start gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100/70 cursor-pointer transition">
            <input type="checkbox" v-model="reclaimOptions.prune_images_all" class="mt-0.5 rounded" />
            <div class="flex-1">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-slate-900 block">Prune All Unused Images</span>
                <span class="text-[10px] font-mono text-indigo-700 font-semibold tabular-nums">{{ reclaimPreview?.images_reclaimable || '0 B' }} ({{ reclaimPreview?.unused_images_count || 0 }} images)</span>
              </div>
              <span class="text-slate-600 text-[11px]">Removes any image that does not have an active container currently running.</span>
            </div>
          </label>

          <!-- Option 3: Stopped Containers -->
          <label class="flex items-start gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100/70 cursor-pointer transition">
            <input type="checkbox" v-model="reclaimOptions.prune_containers" class="mt-0.5 rounded" />
            <div class="flex-1">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-slate-900 block">Prune Unmanaged Stopped Containers</span>
                <span class="text-[10px] font-mono text-indigo-700 font-semibold tabular-nums">{{ reclaimPreview?.containers_reclaimable || '0 B' }} ({{ reclaimPreview?.stopped_containers_count || 0 }} stopped)</span>
              </div>
              <span class="text-slate-600 text-[11px]">Disabled by default. DockTun services (WireGuard, etc.) and Compose stacks are strictly protected.</span>
            </div>
          </label>

          <!-- Option 4: Build Cache -->
          <label class="flex items-start gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100/70 cursor-pointer transition">
            <input type="checkbox" v-model="reclaimOptions.prune_build_cache" class="mt-0.5 rounded" />
            <div class="flex-1">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-slate-900 block">Prune Docker Build Cache</span>
                <span class="text-[10px] font-mono text-indigo-700 font-semibold tabular-nums">{{ reclaimPreview?.build_cache_reclaimable || '0 B' }} ({{ reclaimPreview?.build_cache_count || 0 }} items)</span>
              </div>
              <span class="text-slate-600 text-[11px]">Cleans up cached build steps and layers. Completely safe.</span>
            </div>
          </label>

          <!-- Option 5: Dangling Volumes (With Warning) -->
          <label class="flex items-start gap-3 p-3 rounded-lg border border-amber-300 bg-amber-50/70 hover:bg-amber-50 cursor-pointer transition">
            <input type="checkbox" v-model="reclaimOptions.prune_volumes" class="mt-0.5 rounded" />
            <div class="flex-1">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-amber-900 flex items-center gap-1.5">
                  <AlertTriangle class="h-3.5 w-3.5 text-amber-600 shrink-0" />
                  <span>Prune Dangling Volumes (CAUTION)</span>
                </span>
                <span class="text-[10px] font-mono text-amber-800 font-semibold tabular-nums">{{ reclaimPreview?.volumes_reclaimable || '0 B' }} ({{ reclaimPreview?.dangling_volumes_count || 0 }} volumes)</span>
              </div>
              <span class="text-amber-900 text-[11px] block mt-0.5">
                Permanently deletes unattached volumes. If you have databases or Nextcloud data in unmounted volumes, that data will be lost!
              </span>
            </div>
          </label>
        </div>

        <!-- Output Log if run -->
        <div v-if="reclaimResults.length" class="space-y-1">
          <label class="text-[10px] uppercase font-mono text-slate-600 font-semibold">Execution Output</label>
          <pre class="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-800 max-h-40 overflow-y-auto whitespace-pre-wrap">{{ reclaimResults.join('\n\n') }}</pre>
        </div>

        <div class="flex items-center justify-between pt-3 border-t border-slate-200">
          <button type="button" @click="showReclaimModal = false" :disabled="reclaimLoading" class="cyber-btn-secondary text-xs">
            Close
          </button>

          <button
            type="button"
            @click="executeBatchReclaim"
            :disabled="reclaimLoading || !hasSelectedReclaimOptions"
            class="cyber-btn flex items-center gap-2 font-semibold"
            :class="reclaimOptions.prune_volumes ? '!bg-amber-600 hover:!bg-amber-700 text-white' : ''"
          >
            <RotateCcw v-if="reclaimLoading" class="h-3.5 w-3.5 animate-spin" />
            <Sparkles v-else class="h-3.5 w-3.5" />
            <span>{{ reclaimLoading ? 'Reclaiming Disk…' : `Execute Reclaim (${estimatedReclaimStr})` }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- MODAL: INSPECT VOLUME OR IMAGE                                        -->
    <!-- ===================================================================== -->
    <div
      v-if="selectedItemInspect"
      role="dialog"
      aria-modal="true"
      aria-label="Inspect storage item"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      @click.self="closeInspect"
    >
      <div class="cyber-card max-w-lg w-full p-5 space-y-4 bg-white shadow-xl">
        <div class="flex items-center justify-between border-b border-slate-200 pb-3">
          <div class="flex items-center gap-2">
            <component :is="inspectType === 'volume' ? HardDrive : Layers" class="h-5 w-5 text-indigo-600" />
            <h3 class="text-sm font-bold text-slate-900 font-mono">
              {{ inspectType === 'volume' ? 'Volume Details' : 'Image Details' }}
            </h3>
          </div>
          <button type="button" @click="closeInspect" aria-label="Close" class="text-slate-600 hover:text-slate-900">
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Volume Inspector -->
        <div v-if="inspectType === 'volume'" class="space-y-2 text-xs font-mono">
          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-start justify-between gap-2">
            <div class="min-w-0">
              <span class="text-slate-500 block text-[10px] uppercase">Name</span>
              <span class="text-slate-900 font-bold break-all">{{ selectedItemInspect.name }}</span>
            </div>
            <button
              type="button"
              @click="copyText('inspect_vol_name', selectedItemInspect.name)"
              class="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 shrink-0"
              title="Copy volume name"
            >
              <Check v-if="copiedKey === 'inspect_vol_name'" class="h-3.5 w-3.5 text-emerald-600" />
              <Copy v-else class="h-3.5 w-3.5" />
            </button>
          </div>

          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-start justify-between gap-2">
            <div class="min-w-0">
              <span class="text-slate-500 block text-[10px] uppercase">Mountpoint on Host</span>
              <span class="text-cyan-800 break-all">{{ selectedItemInspect.mountpoint }}</span>
            </div>
            <button
              type="button"
              @click="copyText('inspect_vol_mount', selectedItemInspect.mountpoint)"
              class="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 shrink-0"
              title="Copy mountpoint path"
            >
              <Check v-if="copiedKey === 'inspect_vol_mount'" class="h-3.5 w-3.5 text-emerald-600" />
              <Copy v-else class="h-3.5 w-3.5" />
            </button>
          </div>

          <div class="grid grid-cols-3 gap-2">
            <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <span class="text-slate-500 block text-[10px] uppercase">Size</span>
              <span class="text-slate-900 font-bold tabular-nums">{{ selectedItemInspect.size || 'N/A' }}</span>
            </div>
            <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <span class="text-slate-500 block text-[10px] uppercase">Driver</span>
              <span class="text-slate-800">{{ selectedItemInspect.driver }}</span>
            </div>
            <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <span class="text-slate-500 block text-[10px] uppercase">Scope</span>
              <span class="text-slate-800">{{ selectedItemInspect.scope }}</span>
            </div>
          </div>

          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
            <span class="text-slate-500 block text-[10px] uppercase mb-1">Attached Containers</span>
            <span v-if="selectedItemInspect.containers && selectedItemInspect.containers.length" class="text-emerald-700 font-semibold">
              {{ selectedItemInspect.containers.join(', ') }}
            </span>
            <span v-else class="text-amber-700 font-semibold">None (Dangling / Unmounted)</span>
          </div>
        </div>

        <!-- Image Inspector -->
        <div v-else-if="inspectType === 'image'" class="space-y-2 text-xs font-mono">
          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-start justify-between gap-2">
            <div class="min-w-0">
              <span class="text-slate-500 block text-[10px] uppercase">Repository : Tag</span>
              <span class="text-slate-900 font-bold break-all">
                {{ selectedItemInspect.repository }}:<span class="text-cyan-700">{{ selectedItemInspect.tag }}</span>
              </span>
            </div>
            <button
              type="button"
              @click="copyText('inspect_img_ref', `${selectedItemInspect.repository}:${selectedItemInspect.tag}`)"
              class="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 shrink-0"
              title="Copy image reference"
            >
              <Check v-if="copiedKey === 'inspect_img_ref'" class="h-3.5 w-3.5 text-emerald-600" />
              <Copy v-else class="h-3.5 w-3.5" />
            </button>
          </div>

          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-start justify-between gap-2">
            <div class="min-w-0">
              <span class="text-slate-500 block text-[10px] uppercase">Image ID</span>
              <span class="text-slate-800 break-all">{{ selectedItemInspect.id }}</span>
            </div>
            <button
              type="button"
              @click="copyText('inspect_img_id', selectedItemInspect.id)"
              class="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 shrink-0"
              title="Copy image ID"
            >
              <Check v-if="copiedKey === 'inspect_img_id'" class="h-3.5 w-3.5 text-emerald-600" />
              <Copy v-else class="h-3.5 w-3.5" />
            </button>
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <span class="text-slate-500 block text-[10px] uppercase">Size</span>
              <span class="text-slate-900 font-bold tabular-nums">{{ selectedItemInspect.size }}</span>
            </div>
            <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <span class="text-slate-500 block text-[10px] uppercase">Created</span>
              <span class="text-slate-800">{{ selectedItemInspect.created_since || selectedItemInspect.created_at }}</span>
            </div>
          </div>

          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
            <span class="text-slate-500 block text-[10px] uppercase mb-1">In-Use By Containers</span>
            <span v-if="selectedItemInspect.containers && selectedItemInspect.containers.length" class="text-emerald-700 font-semibold">
              {{ selectedItemInspect.containers.join(', ') }}
            </span>
            <span v-else class="text-slate-600">None (Unused)</span>
          </div>
        </div>

        <div class="flex items-center justify-between pt-2 border-t border-slate-200">
          <button
            v-if="inspectType === 'volume'"
            type="button"
            @click="browseInspectedVolume"
            class="cyber-btn-secondary text-xs flex items-center gap-1.5 text-cyan-800"
          >
            <FolderOpen class="h-3.5 w-3.5 text-cyan-700" />
            <span>Browse Volume Files</span>
          </button>
          <span v-else></span>

          <button type="button" @click="closeInspect" class="cyber-btn-secondary text-xs">
            Close
          </button>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- MODAL: DETAILED PRE-DELETION INFORMATION & CONFIRMATION               -->
    <!-- ===================================================================== -->
    <div
      v-if="pendingDelete"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm permanent deletion"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      @click.self="!deletingInProgress && (pendingDelete = null)"
    >
      <div class="cyber-card max-w-xl w-full max-h-[90vh] overflow-y-auto border-rose-300 bg-white p-5 space-y-4 shadow-xl">
        <!-- Header -->
        <div class="flex items-start justify-between border-b border-slate-200 pb-3">
          <div class="flex items-center gap-2.5">
            <div class="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-600">
              <AlertTriangle class="h-5 w-5" />
            </div>
            <div>
              <h3 class="text-sm font-bold text-slate-900 font-mono">{{ pendingDelete.title }}</h3>
              <p class="text-[11px] text-slate-600 font-mono">{{ pendingDelete.subtitle || 'Review before final deletion' }}</p>
            </div>
          </div>
          <button type="button" @click="pendingDelete = null" :disabled="deletingInProgress" aria-label="Close" class="text-slate-600 hover:text-slate-900">
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Details Grid -->
        <div class="space-y-2 text-xs font-mono">
          <div
            v-for="(det, idx) in pendingDelete.details"
            :key="idx"
            class="flex items-start justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200 gap-2"
          >
            <span class="text-slate-600 shrink-0">{{ det.label }}:</span>
            <span
              class="text-right break-all font-semibold"
              :class="det.highlight ? 'text-amber-800' : 'text-slate-900'"
            >
              {{ det.value }}
            </span>
          </div>
        </div>

        <!-- Scrollable List of Affected Items (if pruning bulk items) -->
        <div v-if="pendingDelete.itemsList && pendingDelete.itemsList.length" class="space-y-1.5">
          <div class="flex items-center justify-between text-[11px] font-mono text-slate-700 font-semibold">
            <span>Items to be Permanently Removed ({{ pendingDelete.itemsList.length }}):</span>
          </div>
          <div class="max-h-44 overflow-y-auto space-y-1 border border-slate-200 rounded-lg p-2 bg-slate-50 text-xs font-mono">
            <div
              v-for="(it, i) in pendingDelete.itemsList"
              :key="i"
              class="flex items-center justify-between py-1 px-1.5 rounded hover:bg-white"
            >
              <span class="text-slate-900 truncate pr-2" :title="it.name">{{ it.name }}</span>
              <div class="flex items-center gap-2 shrink-0">
                <span v-if="it.info" class="text-[10px] text-slate-500">{{ it.info }}</span>
                <span class="text-amber-700 font-bold text-[11px] tabular-nums">{{ it.size }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- High-Impact Danger Callout -->
        <div class="p-3 rounded-lg border border-rose-200 bg-rose-50 text-xs font-mono flex items-start gap-2.5 text-rose-900">
          <ShieldAlert class="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
          <div class="leading-relaxed">
            {{ pendingDelete.warning }}
          </div>
        </div>

        <!-- Inline error banner if deletion failed -->
        <div v-if="pendingDeleteError" role="alert" class="p-3 rounded-lg border border-rose-300 bg-rose-100 text-xs font-mono text-rose-900 break-words">
          {{ pendingDeleteError }}
        </div>

        <!-- Footer Actions -->
        <div class="flex items-center justify-between pt-3 border-t border-slate-200">
          <button
            type="button"
            @click="pendingDelete = null"
            :disabled="deletingInProgress"
            class="cyber-btn-secondary text-xs"
          >
            Cancel
          </button>

          <button
            type="button"
            @click="executePendingDelete"
            :disabled="deletingInProgress"
            class="cyber-btn flex items-center gap-2 !bg-rose-600 hover:!bg-rose-700 text-white font-semibold text-xs shadow-sm"
          >
            <RotateCcw v-if="deletingInProgress" class="h-3.5 w-3.5 animate-spin" />
            <Trash2 v-else class="h-3.5 w-3.5" />
            <span>{{ deletingInProgress ? 'Deleting…' : pendingDelete.confirmButtonText }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
