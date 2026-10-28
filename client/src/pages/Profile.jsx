// client/src/pages/Profile.jsx
import { useEffect, useRef, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import PhotoLightbox from "../components/PhotoLightbox.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import SafeImage from "../components/SafeImage.jsx";
import { useAlert } from "../context/AlertContext";
import Loader from "../components/Loader.jsx";
import SEO from "../components/SEO";
import { compressProfilePhoto } from "../utils/imageCompressor";
import api from "../utils/api";
import {
  getMyProfile,
  uploadProfilePhoto,
  deleteProfilePhoto,
  setPrimaryPhoto,
} from "../services/userService";
import {
  safeCardImg,
  safeAvatarImg,
  safeMediaUrl,
  sanitizeText,
} from "../utils/mediaSecurity";

const MAX_PHOTOS = 6;
const MAX_FILE_SIZE_MB = 10;
const MAX_FILE_SIZE = MAX_FILE_SIZE_MB * 1024 * 1024;

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const ALLOWED_IMAGE_EXT = /\.(jpe?g|png|webp|gif)$/i;

function Profile() {
  const { user: authUser, updateUser, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useAlert();

  const fileInputRef = useRef(null);
  const deleteModalRef = useRef(null);
  const deleteBtnRef = useRef(null);

  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [photoToDelete, setPhotoToDelete] = useState(null);
  const [deletingPhoto, setDeletingPhoto] = useState(false);

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [confirmText, setConfirmText] = useState("");

  const isOAuthUser = authUser?.oauthProvider === "google";

  const loadProfile = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await getMyProfile();
      setProfile(data.user);
    } catch (err) {
      const msg = err.response?.data?.message || "Failed to load profile";
      setError(msg);
      toast.error(msg, "Error", 4000);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(""), 3000);
    return () => clearTimeout(timer);
  }, [success]);

  useEffect(() => {
    if (!showDeleteModal) return;
    const previousFocus = document.activeElement;
    setTimeout(() => deleteBtnRef.current?.focus(), 100);
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        closeDeleteModal();
        return;
      }
      if (e.key === "Tab" && deleteModalRef.current) {
        const focusable = deleteModalRef.current.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
      if (previousFocus && typeof previousFocus.focus === "function") {
        previousFocus.focus();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDeleteModal]);

  const handleSelectPhoto = () => {
    if ((profile?.photos?.length || 0) >= MAX_PHOTOS) {
      toast.warning(
        `Maximum ${MAX_PHOTOS} photos allowed`,
        "Limit Reached",
        3000,
      );
      return;
    }
    fileInputRef.current?.click();
  };

  const handleUploadPhoto = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setError("");
    setSuccess("");

    if (
      !ALLOWED_IMAGE_TYPES.has(file.type) ||
      !ALLOWED_IMAGE_EXT.test(file.name || "")
    ) {
      toast.warning(
        "Only JPG, PNG, WEBP, or GIF images are allowed",
        "Invalid File Type",
        3000,
      );
      event.target.value = "";
      return;
    }

    if (file.size > MAX_FILE_SIZE) {
      toast.warning(
        `Image must be less than ${MAX_FILE_SIZE_MB}MB`,
        "File Too Large",
        3000,
      );
      event.target.value = "";
      return;
    }

    try {
      setUploading(true);
      const compressedFile = await compressProfilePhoto(file);
      const data = await uploadProfilePhoto(compressedFile);
      setProfile((prev) => ({ ...prev, photos: data.photos }));
      updateUser({ ...authUser, photos: data.photos });
    } catch (err) {
      const msg = err.response?.data?.message || "Failed to upload photo";
      setError(msg);
      toast.error(msg, "Error", 4000);
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  };

  const handleDeletePhoto = async (photoId) => {
    try {
      setDeletingPhoto(true);
      setError("");
      setSuccess("");
      const data = await deleteProfilePhoto(photoId);
      setProfile((prev) => ({ ...prev, photos: data.photos }));
      updateUser({ ...authUser, photos: data.photos });
      setSuccess("Photo deleted successfully");
    } catch (err) {
      const msg = err.response?.data?.message || "Failed to delete photo";
      setError(msg);
      toast.error(msg, "Error", 4000);
    } finally {
      setPhotoToDelete(null);
      setDeletingPhoto(false);
    }
  };

  const handleSetPrimary = async (photoId) => {
    try {
      setError("");
      setSuccess("");
      const data = await setPrimaryPhoto(photoId);
      setProfile((prev) => ({ ...prev, photos: data.photos }));
      updateUser({ ...authUser, photos: data.photos });
      setSuccess("Primary photo updated");
    } catch (err) {
      const msg =
        err.response?.data?.message || "Failed to update primary photo";
      setError(msg);
      toast.error(msg, "Error", 4000);
    }
  };

  const handleDeleteAccount = async () => {
    if (confirmText !== "DELETE") {
      toast.error(
        "Please type DELETE to confirm",
        "Confirmation Required",
        3000,
      );
      return;
    }
    if (!isOAuthUser && !deletePassword) {
      toast.error("Please enter your password", "Password Required", 3000);
      return;
    }
    setDeleteLoading(true);
    try {
      await api.delete("/account", {
        data: { password: isOAuthUser ? undefined : deletePassword },
      });
      localStorage.removeItem("accessToken");
      localStorage.removeItem("user");
      try {
        await logout();
      } catch {}
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500);
    } catch (err) {
      const msg = err.response?.data?.message || "Failed to deactivate account";
      toast.error(msg, "Error", 5000);
      setDeleteLoading(false);
    }
  };

  const closeDeleteModal = () => {
    setShowDeleteModal(false);
    setDeletePassword("");
    setConfirmText("");
  };

  if (loading) {
    return (
      <>
        <SEO title="My Profile" path="/profile" noIndex />
        <main id="main-content">
          <Loader full text="Loading your profile" icon="person-fill" />
        </main>
      </>
    );
  }

  if (!profile) {
    return (
      <>
        <SEO title="Profile Error" path="/profile" noIndex />
        <main className="container py-5" id="main-content">
          <div
            className="alert alert-danger d-flex align-items-center gap-3"
            role="alert"
          >
            <i
              className="bi bi-exclamation-triangle-fill fs-4"
              aria-hidden="true"
            ></i>
            <div>
              <strong>Failed to load profile</strong>
              <p className="mb-0 small">{error || "Profile not found."}</p>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-outline-danger ms-auto"
              onClick={loadProfile}
            >
              Retry
            </button>
          </div>
        </main>
      </>
    );
  }

  const rawPhotos = Array.isArray(profile.photos) ? profile.photos : [];
  // Gate every photo URL BEFORE it reaches the grid or the lightbox.
  const safePhotos = rawPhotos
    .map((p) => {
      const u = p?.url || p?.secure_url;
      const s = safeMediaUrl(u);
      return s ? { ...p, url: s } : null;
    })
    .filter(Boolean);

  const photoCount = safePhotos.length;
  const primaryPhoto = safePhotos.find((p) => p.isPrimary) || safePhotos[0];
  const displayname = sanitizeText(profile.name, 60) || "Member";

  return (
    <>
      <SEO
        title={`My Profile — ${sanitizeText(profile.name, 80)} | Maya Milan`}
        description="View and manage your Maya Milan dating profile."
        path="/profile"
        noIndex
      />

      <main className="profile-page py-4 py-md-5" id="main-content">
        <div className="container">
          <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-3 mb-4">
            <h1 className="fw-bold mb-1">My Profile</h1>
            <button
              type="button"
              className="btn btn-outline-primary"
              onClick={() => navigate("/profile/edit")}
              aria-label="Edit profile"
            >
              <i className="bi bi-pencil me-2" aria-hidden="true"></i>
              Edit Profile
            </button>
          </div>

          {error && (
            <div className="alert alert-danger" role="alert">
              {error}
            </div>
          )}
          {success && (
            <div className="alert alert-success" role="alert">
              {success}
            </div>
          )}

          <div className="card border-0 shadow-sm rounded-4 mb-4">
            <div className="card-body p-3 p-md-4">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <div>
                  <h4 className="fw-bold mb-1">Your Photos</h4>
                  <small className="text-muted">
                    {photoCount}/{MAX_PHOTOS} photos
                  </small>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleSelectPhoto}
                  disabled={uploading || photoCount >= MAX_PHOTOS}
                  aria-label={`Add photo. ${photoCount} of ${MAX_PHOTOS} uploaded`}
                >
                  {uploading ? (
                    <>
                      <span
                        className="spinner-border spinner-border-sm me-2"
                        aria-hidden="true"
                      ></span>
                      Uploading...
                    </>
                  ) : (
                    <>
                      <i className="bi bi-plus-lg me-2" aria-hidden="true"></i>
                      Add Photo
                    </>
                  )}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="d-none"
                  onChange={handleUploadPhoto}
                  aria-hidden="true"
                />
              </div>

              {photoCount > 0 ? (
                <div className="row g-3">
                  {safePhotos.map((photo, index) => (
                    <div
                      className="col-6 col-md-4"
                      key={photo.publicId || `idx-${index}`}
                    >
                      <div className="profile-photo-card position-relative">
                        <SafeImage
                          src={safeCardImg(photo.url)}
                          alt={`${displayname} photo ${index + 1}`}
                          className="profile-photo"
                          loading="lazy"
                          style={{ objectFit: "cover" }}
                          onClick={() => setLightboxIndex(index)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setLightboxIndex(index);
                            }
                          }}
                        />
                        {photo.isPrimary && (
                          <span className="badge bg-primary position-absolute top-0 start-0 m-2">
                            <i
                              className="bi bi-star-fill me-1"
                              aria-hidden="true"
                            ></i>
                            Primary
                          </span>
                        )}
                        <div className="profile-photo-actions position-absolute bottom-0 start-0 end-0 p-2">
                          {!photo.isPrimary && (
                            <button
                              type="button"
                              className="btn btn-light btn-sm me-1"
                              onClick={() => handleSetPrimary(photo.publicId)}
                              aria-label={`Set photo ${index + 1} as primary`}
                              disabled={deletingPhoto}
                            >
                              <i className="bi bi-star" aria-hidden="true"></i>
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setPhotoToDelete(photo.publicId)}
                            aria-label={`Delete photo ${index + 1}`}
                            disabled={deletingPhoto}
                          >
                            <i className="bi bi-trash" aria-hidden="true"></i>
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="profile-empty-photos text-center py-5">
                  <div className="empty-photo-icon mb-3">
                    <i
                      className="bi bi-images fs-1 text-muted"
                      aria-hidden="true"
                    ></i>
                  </div>
                  <h5 className="fw-bold">Add your first photo</h5>
                  <p className="text-muted mb-3">
                    Profiles with photos are more likely to get noticed.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleSelectPhoto}
                    aria-label="Upload your first photo"
                  >
                    <i className="bi bi-camera me-2" aria-hidden="true"></i>
                    Upload Photo
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="card border-0 shadow-sm rounded-4 mb-4">
            <div className="card-body p-4">
              <div className="d-flex align-items-center gap-3 mb-4">
                <div className="profile-avatar">
                  <SafeImage
                    src={safeAvatarImg(primaryPhoto?.url)}
                    alt=""
                    style={{ objectFit: "cover" }}
                  />
                </div>
                <div>
                  <h2 className="fw-bold mb-1">{displayname}</h2>
                  <p className="text-muted mb-0">
                    {sanitizeText(profile.email, 120)}
                  </p>
                </div>
              </div>

              <div className="row g-4">
                <div className="col-12 col-md-6">
                  <small className="text-muted d-block">Gender</small>
                  <strong>
                    {sanitizeText(profile.gender, 40) || "Not specified"}
                  </strong>
                </div>
                <div className="col-12 col-md-6">
                  <small className="text-muted d-block">
                    Relationship Goal
                  </small>
                  <strong>
                    {sanitizeText(profile.relationshipGoal, 40) ||
                      "Not specified"}
                  </strong>
                </div>
                <div className="col-12">
                  <small className="text-muted d-block">Bio</small>
                  <p className="mb-0">
                    {sanitizeText(profile.bio, 1000) ||
                      "Tell people a little about yourself."}
                  </p>
                </div>
                <div className="col-12 col-md-6">
                  <small className="text-muted d-block">Occupation</small>
                  <strong>
                    {sanitizeText(profile.occupation, 60) || "Not specified"}
                  </strong>
                </div>
                <div className="col-12 col-md-6">
                  <small className="text-muted d-block">Education</small>
                  <strong>
                    {sanitizeText(profile.education, 60) || "Not specified"}
                  </strong>
                </div>
                <div className="col-12">
                  <small className="text-muted d-block">Interests</small>
                  {Array.isArray(profile.interests) &&
                  profile.interests.length > 0 ? (
                    <div className="d-flex flex-wrap gap-2 mt-2">
                      {profile.interests
                        .map((i) => sanitizeText(i, 40))
                        .filter(Boolean)
                        .map((interest, i) => (
                          <span
                            key={`pi-${i}`}
                            className="badge rounded-pill bg-light text-dark border"
                          >
                            {interest}
                          </span>
                        ))}
                    </div>
                  ) : (
                    <span className="text-muted">No interests added yet.</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="card rounded-4 mb-4 profile-danger-zone">
            <div className="card-body p-4">
              <div className="d-flex align-items-start gap-3 mb-3">
                <div className="profile-danger-icon">
                  <i
                    className="bi bi-exclamation-triangle-fill"
                    aria-hidden="true"
                  ></i>
                </div>
                <div className="flex-grow-1">
                  <h4 className="fw-bold mb-1 profile-danger-title">
                    Danger Zone
                  </h4>
                  <p className="text-muted mb-0 small">
                    These actions are permanent and cannot be undone. Please be
                    careful.
                  </p>
                </div>
              </div>
              <div className="profile-danger-action">
                <div>
                  <h6 className="fw-bold mb-1">Delete my account</h6>
                  <p className="text-muted mb-0 small">
                    Your account will be{" "}
                    <strong>deactivated immediately</strong> and{" "}
                    <strong>permanently deleted after 15 days</strong>. You can
                    reactivate by logging in during the grace period.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-danger d-flex align-items-center gap-2 flex-shrink-0"
                  onClick={() => setShowDeleteModal(true)}
                  style={{ minWidth: 160 }}
                  aria-label="Delete account"
                >
                  <i className="bi bi-trash-fill" aria-hidden="true"></i>
                  Delete Account
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>

      {lightboxIndex !== null && (
        <PhotoLightbox
          photos={safePhotos}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}

      <ConfirmDialog
        open={photoToDelete !== null}
        title="Delete this photo?"
        message="This photo will be permanently removed from your profile. This action cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        danger
        icon="bi-trash-fill"
        onCancel={() => setPhotoToDelete(null)}
        onConfirm={() => handleDeletePhoto(photoToDelete)}
      />

      {showDeleteModal && (
        <div className="delete-modal-overlay" onClick={closeDeleteModal}>
          <div
            ref={deleteModalRef}
            className="delete-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="delete-modal-header">
              <div className="d-flex align-items-center gap-2">
                <i
                  className="bi bi-exclamation-triangle-fill fs-4"
                  aria-hidden="true"
                ></i>
                <h5
                  className="modal-title fw-bold mb-0"
                  id="delete-account-title"
                >
                  Delete Your Account
                </h5>
              </div>
              <button
                type="button"
                className="btn-close btn-close-white"
                onClick={closeDeleteModal}
                disabled={deleteLoading}
                aria-label="Close"
              ></button>
            </div>

            <div className="delete-modal-body">
              <div className="delete-modal-warning" role="alert">
                <i
                  className="bi bi-info-circle-fill text-warning mt-1"
                  aria-hidden="true"
                ></i>
                <div className="small">
                  <strong>15-day grace period:</strong> Your account will be
                  hidden immediately but permanently deleted after 15 days. You
                  can reactivate by logging in during that time.
                </div>
              </div>

              <p className="mb-3">
                <strong>This will permanently remove:</strong>
              </p>
              <ul className="mb-3 ps-4">
                <li>Your profile and all photos</li>
                <li>All posts, comments, and reactions</li>
                <li>All messages and conversations</li>
                <li>All matches and connections</li>
              </ul>

              {!isOAuthUser && (
                <div className="mb-3">
                  <label
                    className="form-label fw-semibold small"
                    htmlFor="deletePassword"
                  >
                    Confirm your password
                  </label>
                  <div className="input-group">
                    <span className="input-group-text bg-light">
                      <i className="bi bi-lock" aria-hidden="true"></i>
                    </span>
                    <input
                      type="password"
                      className="form-control"
                      id="deletePassword"
                      placeholder="Enter your password"
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      disabled={deleteLoading}
                      autoComplete="current-password"
                    />
                  </div>
                </div>
              )}

              {isOAuthUser && (
                <div className="delete-modal-oauth-info" role="status">
                  <i
                    className="bi bi-google text-primary"
                    aria-hidden="true"
                  ></i>
                  <span className="small">
                    You signed in with Google — no password required.
                  </span>
                </div>
              )}

              <div className="mb-2">
                <label
                  className="form-label fw-semibold small"
                  htmlFor="confirmDelete"
                >
                  Type <code className="text-danger">DELETE</code> to confirm
                </label>
                <input
                  type="text"
                  className="form-control"
                  id="confirmDelete"
                  placeholder="DELETE"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  disabled={deleteLoading}
                  autoComplete="off"
                />
              </div>
            </div>

            <div className="delete-modal-footer">
              <button
                type="button"
                className="btn btn-outline-secondary"
                onClick={closeDeleteModal}
                disabled={deleteLoading}
              >
                Cancel
              </button>
              <button
                ref={deleteBtnRef}
                type="button"
                className="btn btn-danger d-flex align-items-center gap-2"
                onClick={handleDeleteAccount}
                disabled={
                  deleteLoading ||
                  confirmText !== "DELETE" ||
                  (!isOAuthUser && !deletePassword)
                }
              >
                {deleteLoading ? (
                  <>
                    <span
                      className="spinner-border spinner-border-sm"
                      aria-hidden="true"
                    ></span>
                    Deactivating...
                  </>
                ) : (
                  <>
                    <i className="bi bi-trash-fill" aria-hidden="true"></i>
                    Yes, Delete My Account
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default Profile;
