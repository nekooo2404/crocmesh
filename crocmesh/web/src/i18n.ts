export type Locale = 'vi' | 'en';

export interface Messages {
  title: string;
  subtitle: string;
  milestoneBadge: string;
  langToggleLabel: string;
  tabSend: string;
  tabReceive: string;
  tabStatus: string;
  capabilitiesHeading: string;
  roadmapHeading: string;
  supported: string;
  unsupported: string;
  capWebCrypto: string;
  capWebRTC: string;
  capFileSystemAccess: string;
  capOPFS: string;
  capStreams: string;
  roadmapM0: string;
  roadmapM1: string;
  roadmapM2: string;
  roadmapM3: string;
  roadmapM4: string;
  // Sender UI (TASK-105)
  sendHeading: string;
  pickFilesLabel: string;
  noFilesSelected: string;
  filesSelectedSummary: (count: number, sizeText: string) => string;
  addRecipientLabel: string;
  recipientPlaceholder: string;
  addRecipientButton: string;
  cancelAllButton: string;
  copyLinkButton: string;
  copiedLabel: string;
  copyErrorLabel: string;
  cancelPeerButton: string;
  retryPeerButton: string;
  noRecipientsYet: string;
  activeConcurrencyHint: (active: number, max: number) => string;
  slotStateLabels: Record<string, string>;
  // Receiver UI (TASK-106 & TASK-107)
  receiveHeading: string;
  inviteCodeLabel: string;
  inviteCodePlaceholder: string;
  fragmentScrubbedNotice: string;
  connectButton: string;
  acceptOfferButton: string;
  rejectOfferButton: string;
  storageStrategyLabel: string;
  storageFileSystem: string;
  storageOpfs: string;
  storageBlobCap: string;
  storageUnsupported: string;
  invalidCodeError: string;
  offerRejectedNotice: string;
  offerAcceptedNotice: string;
  swarmOptInLabel: string;
  swarmOptInHint: string;
  startLiveRoomButton: string;
  stopLiveRoomButton: string;
  liveRoomReadyLabel: string;
  liveWaitingPeers: string;
  liveReceiveButton: string;
  liveReceivingLabel: string;
  liveCompletedLabel: string;
}

export const MESSAGES: Record<Locale, Messages> = {
  vi: {
    title: 'CrocMesh',
    subtitle:
      'Truyền file P2P bảo mật đầu cuối từ 1 người gửi đến nhiều người nhận, hỗ trợ cross-LAN, multi-relay và chunk-level swarm.',
    milestoneBadge: 'M1 MVP',
    langToggleLabel: 'English',
    tabSend: 'Gửi file (1→N)',
    tabReceive: 'Nhận file',
    tabStatus: 'Trình duyệt & Lộ trình',
    capabilitiesHeading: 'Khả năng trình duyệt hiện tại',
    roadmapHeading: 'Lộ trình triển khai',
    supported: 'Hỗ trợ',
    unsupported: 'Chưa hỗ trợ',
    capWebCrypto: 'Web Crypto API (E2EE)',
    capWebRTC: 'WebRTC DataChannel (P2P)',
    capFileSystemAccess: 'File System Access API (ghi trực tiếp)',
    capOPFS: 'Origin Private File System (OPFS)',
    capStreams: 'Web Streams API (đọc/ghi theo khối)',
    roadmapM0: 'M0 — Baseline, pin upstream croc/, khung Go + Web',
    roadmapM1: 'M1 — Fan-out 1→N qua Croc relay (mỗi peer 1 phiên riêng)',
    roadmapM2: 'M2 — WebRTC P2P trực tiếp + TURN cross-LAN + link phòng chung',
    roadmapM3: 'M3 — Checkpoint Resume + cụm Multi-Relay allowlist & failover',
    roadmapM4: 'M4 — Chunk-level Swarm (người nhận chia sẻ lại sau khi verify)',
    sendHeading: 'Tạo nhóm gửi đa người nhận',
    pickFilesLabel: 'Chọn một hoặc nhiều file',
    noFilesSelected: 'Chưa chọn file nào. File được đọc theo từng khối (streaming), không nạp toàn bộ vào RAM.',
    filesSelectedSummary: (count, sizeText) => `Đã chọn ${count} file · Tổng dung lượng ${sizeText}`,
    addRecipientLabel: 'Tên người nhận (tùy chọn)',
    recipientPlaceholder: 'Ví dụ: Máy A, Đồng nghiệp B...',
    addRecipientButton: 'Tạo lời mời riêng',
    cancelAllButton: 'Hủy tất cả',
    copyLinkButton: 'Sao chép link mời',
    copiedLabel: 'Đã sao chép',
    copyErrorLabel: 'Không thể tự sao chép (trình duyệt chặn clipboard). Hãy bôi đen và copy mã thủ công.',
    cancelPeerButton: 'Hủy',
    retryPeerButton: 'Tạo mã mới',
    noRecipientsYet: 'Chưa có người nhận nào. Nhấn "Tạo lời mời riêng" để sinh mã CSPRNG độc lập cho từng người.',
    activeConcurrencyHint: (active, max) => `Đang hoạt động: ${active}/${max} phiên song song (tối đa ${max})`,
    slotStateLabels: {
      queued: 'Đang chờ hàng đợi',
      waiting_peer: 'Chờ người nhận',
      connecting: 'Đang kết nối',
      transferring: 'Đang truyền',
      verifying: 'Đang xác minh hash',
      completed: 'Hoàn tất (đã xác minh)',
      cancelled: 'Đã hủy',
      failed: 'Lỗi',
      rejected: 'Bị từ chối',
    },
    receiveHeading: 'Nhận file từ lời mời bảo mật',
    inviteCodeLabel: 'Mã lời mời',
    inviteCodePlaceholder: 'Nhập mã dạng abcd-1234-efgh-5678',
    fragmentScrubbedNotice: 'Đã đọc mã từ URL fragment và tự động xóa khỏi thanh địa chỉ để bảo mật.',
    connectButton: 'Kiểm tra lời mời',
    acceptOfferButton: 'Chấp nhận & lưu file',
    rejectOfferButton: 'Từ chối',
    storageStrategyLabel: 'Chế độ lưu trữ khả dụng',
    storageFileSystem: 'File System Access API (ghi trực tiếp xuống đĩa, hỗ trợ file rất lớn)',
    storageOpfs: 'OPFS streaming (hỗ trợ file lớn trong sandbox trình duyệt)',
    storageBlobCap: 'Blob fallback có giới hạn (tối đa 128 MiB trong RAM)',
    storageUnsupported: 'Trình duyệt không hỗ trợ ghi file vượt giới hạn 128 MiB',
    invalidCodeError: 'Mã lời mời không hợp lệ (chỉ gồm chữ, số, dấu gạch ngang, 4–128 ký tự).',
    offerRejectedNotice: 'Đã từ chối phiên nhận file.',
    offerAcceptedNotice: 'Đã chấp nhận và sẵn sàng nhận luồng dữ liệu có xác minh.',
    swarmOptInLabel: 'Bật chia sẻ lại chunk đã xác minh (Swarm opt-in)',
    swarmOptInHint: 'Chỉ chia sẻ các chunk đã khớp SHA-256 cho thành viên được duyệt trong cùng phòng; có thể tắt bất cứ lúc nào.',
    startLiveRoomButton: 'Phát P2P trực tiếp (PC ↔ Điện thoại)',
    stopLiveRoomButton: 'Đóng phòng P2P',
    liveRoomReadyLabel: 'Phòng P2P đã sẵn sàng — gửi link này sang điện thoại hoặc máy khác:',
    liveWaitingPeers: 'Đang chờ điện thoại/máy nhận mở link...',
    liveReceiveButton: 'Kết nối & tải file P2P',
    liveReceivingLabel: 'Đang truyền P2P mã hóa đầu cuối...',
    liveCompletedLabel: 'Đã nhận xong & xác minh SHA-256 thành công!',
  },
  en: {
    title: 'CrocMesh',
    subtitle:
      'End-to-end encrypted P2P file transfer from one sender to many recipients, with cross-LAN, multi-relay, and chunk-level swarm.',
    milestoneBadge: 'M1 MVP',
    langToggleLabel: 'Tiếng Việt',
    tabSend: 'Send files (1→N)',
    tabReceive: 'Receive files',
    tabStatus: 'Browser & Roadmap',
    capabilitiesHeading: 'Browser capabilities',
    roadmapHeading: 'Delivery roadmap',
    supported: 'Supported',
    unsupported: 'Unavailable',
    capWebCrypto: 'Web Crypto API (E2EE)',
    capWebRTC: 'WebRTC DataChannel (P2P)',
    capFileSystemAccess: 'File System Access API (direct disk write)',
    capOPFS: 'Origin Private File System (OPFS)',
    capStreams: 'Web Streams API (bounded streaming)',
    roadmapM0: 'M0 — Baseline, pinned upstream croc/, Go + Web scaffold',
    roadmapM1: 'M1 — 1→N Croc relay fan-out (isolated session per peer)',
    roadmapM2: 'M2 — Direct WebRTC P2P + TURN cross-LAN + shared room link',
    roadmapM3: 'M3 — Checkpoint Resume + allowlisted Multi-Relay failover',
    roadmapM4: 'M4 — Chunk-level Swarm (verified peer redistribution)',
    sendHeading: 'Create multi-recipient transfer group',
    pickFilesLabel: 'Select one or more files',
    noFilesSelected: 'No files selected. Files are read in bounded slices without loading whole files into RAM.',
    filesSelectedSummary: (count, sizeText) => `${count} file(s) selected · Total ${sizeText}`,
    addRecipientLabel: 'Recipient label (optional)',
    recipientPlaceholder: 'e.g., Alice, Laptop B...',
    addRecipientButton: 'Create private invite',
    cancelAllButton: 'Cancel all',
    copyLinkButton: 'Copy invite link',
    copiedLabel: 'Copied',
    copyErrorLabel: 'Clipboard access blocked. Please select and copy the invite code manually.',
    cancelPeerButton: 'Cancel',
    retryPeerButton: 'New invite',
    noRecipientsYet: 'No recipients yet. Click "Create private invite" to generate an isolated CSPRNG code per peer.',
    activeConcurrencyHint: (active, max) => `Active: ${active}/${max} concurrent sessions (limit ${max})`,
    slotStateLabels: {
      queued: 'Queued',
      waiting_peer: 'Waiting for peer',
      connecting: 'Connecting',
      transferring: 'Transferring',
      verifying: 'Verifying hash',
      completed: 'Completed (verified)',
      cancelled: 'Cancelled',
      failed: 'Failed',
      rejected: 'Rejected',
    },
    receiveHeading: 'Receive files from private invite',
    inviteCodeLabel: 'Invite code',
    inviteCodePlaceholder: 'Enter code e.g. abcd-1234-efgh-5678',
    fragmentScrubbedNotice: 'Invite code was parsed from URL fragment and scrubbed from the address bar.',
    connectButton: 'Inspect invite',
    acceptOfferButton: 'Accept & save files',
    rejectOfferButton: 'Reject',
    storageStrategyLabel: 'Available storage strategy',
    storageFileSystem: 'File System Access API (direct streaming to disk, large files supported)',
    storageOpfs: 'OPFS streaming (large files supported in origin sandbox)',
    storageBlobCap: 'Guarded Blob fallback (capped at 128 MiB in RAM)',
    storageUnsupported: 'Browser cannot safely receive files exceeding the 128 MiB cap',
    invalidCodeError: 'Invalid invite code (alphanumeric and dashes only, 4–128 chars).',
    offerRejectedNotice: 'Transfer offer rejected.',
    offerAcceptedNotice: 'Accepted and ready to receive verified stream.',
    swarmOptInLabel: 'Opt in to share verified chunks (Swarm)',
    swarmOptInHint: 'Only shares SHA-256 verified chunks with authorized peers in this private room; pause or disable anytime.',
    startLiveRoomButton: 'Start live P2P room (PC ↔ Phone)',
    stopLiveRoomButton: 'Close P2P room',
    liveRoomReadyLabel: 'Live P2P room ready — open this link on your phone or another device:',
    liveWaitingPeers: 'Waiting for phone/device to open the link...',
    liveReceiveButton: 'Connect & receive via P2P',
    liveReceivingLabel: 'Receiving end-to-end encrypted P2P stream...',
    liveCompletedLabel: 'Transfer complete & SHA-256 verified!',
  },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}
