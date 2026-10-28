// client/src/pages/UserProfile.jsx
import { useEffect, useState, useRef, useCallback, useMemo } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import {
  getUserById,
  reportUser,
  toggleBlockUser,
  getBlockStatus,
} from "../services/userService";
import { likeUser, unlikeUser } from "../services/matchService";
import PhotoLightbox from "../components/PhotoLightbox.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import SafeImage from "../components/SafeImage.jsx";
import { useAlert } from "../context/AlertContext";
import Loader from "../components/Loader.jsx";
import SEO from "../components/SEO";
import {
  safeCardImg,
  safeMediaUrl,
  isValidObjectId,
  sanitizeText,
  sanitizeMultilineText,
} from "../utils/mediaSecurity";

function UserProfile() {
  const { userId: rawUserId } = useParams();
  const safeUserId = isValidObjectId(rawUserId) ? String(rawUserId) : null;

  const navigate = useNavigate();
  const toast = useAlert();

  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lightboxIndex, setLightboxIndex] = useState(null);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportMessage, setReportMessage] = useState("");
  const [reporting, setReporting] = useState(false);
  const [blockStatus, setBlockStatus] = useState({
    iBlocked: false,
    blockedMe: false,
  });
  const [blocking, setBlocking] = useState(false);
  const [showBlockConfirm, setShowBlockConfirm] = useState(false);

  const reportModalRef = useRef(null);
  const reportTextareaRef = useRef(null);

  const handleBack = useCallback(() => {
    if (
      window.history.length > 2 &&
      document.referrer.includes(window.location.origin)
    ) {
      navigate(-1);
    } else {
      navigate("/discover");
    }
  }, [navigate]);

  useEffect(() => {
    let cancelled = false;

    const fetchProfile = async () => {
      if (!safeUserId) {
        setError("User not found");
        setLoading(false);
        return;
      }
      try {
        setLoading(true);
        setError("");

        const data = await getUserById(safeUserId);
        if (cancelled) return;

        if (!data?.success || !data?.user) {
          setError("User not found");
          setProfile(null);
          return;
        }

        let bs = { iBlocked: false, blockedMe: false };
        try {
          const status = await getBlockStatus(safeUserId);
          bs = {
            iBlocked: Boolean(status?.iBlocked),
            blockedMe: Boolean(status?.blockedMe),
          };
        } catch {}
        if (cancelled) return;

        // PRIVACY: never reveal that this user blocked me.
        if (bs.blockedMe) {
          setError("User not found");
          setProfile(null);
          return;
        }

        setProfile(data.user);
        setBlockStatus(bs);
      } catch {
        if (cancelled) return;
        setError("User not found"); // generic, no internal leak
        setProfile(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchProfile();
    return () => {
      cancelled = true;
    };
  }, [safeUserId]);

  useEffect(() => {
    if (!reportOpen) return;
    const previousFocus = document.activeElement;
    setTimeout(() => reportTextareaRef.current?.focus(), 100);
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        setReportOpen(false);
        return;
      }
      if (e.key === "Tab" && reportModalRef.current) {
        const focusable = reportModalRef.current.querySelectorAll(
          'button:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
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
      previousFocus?.focus?.();
    };
  }, [reportOpen]);

  const handleLike = async () => {
    if (!profile?._id || !isValidObjectId(profile._id)) return;
    const tid = String(profile._id);
    try {
      if (profile.isLiked) {
        const response = await unlikeUser(tid);
        if (response?.success) {
          setProfile((prev) => ({ ...prev, isLiked: false, isMatched: false }));
          toast.info("Like removed", "Unlike", 2000);
        }
      } else {
        const response = await likeUser(tid);
        if (response?.success) {
          setProfile((prev) => ({
            ...prev,
            isLiked: true,
            isMatched: response.matched ? true : prev.isMatched,
          }));
          if (response.matched) {
            toast.success(
              "It's a Match! 💕",
              `You and ${sanitizeText(profile.name, 40)} liked each other`,
              3000,
            );
          }
        }
      }
    } catch (err) {
      toast.error(
        err.response?.data?.message || "Action failed",
        "Error",
        4000,
      );
    }
  };

  const handleReport = async () => {
    if (!profile?._id || !isValidObjectId(profile._id)) return;
    const clean = sanitizeMultilineText(reportMessage, 500);
    if (clean.length < 10) {
      toast.warning("Please write a longer reason for reporting");
      return;
    }
    try {
      setReporting(true);
      const res = await reportUser(String(profile._id), clean);
      toast.success(
        res?.message || "Report submitted successfully 🚩",
        "Thank you",
        2000,
      );
      setReportOpen(false);
      setReportMessage("");
    } catch (err) {
      toast.error(
        err.response?.data?.message || "Failed to submit report",
        "Error",
        4000,
      );
    } finally {
      setReporting(false);
    }
  };

  const handleBlock = async () => {
    if (!safeUserId) return;
    try {
      setBlocking(true);
      const res = await toggleBlockUser(safeUserId);
      setBlockStatus((prev) => ({ ...prev, iBlocked: Boolean(res?.blocked) }));
      if (res?.blocked) {
        toast.warning(
          `${sanitizeText(profile?.name, 40)} has been blocked 🚫`,
          "User blocked",
          3000,
        );
      }
    } catch (err) {
      toast.error(
        err.response?.data?.message || "Failed to update block",
        "Error",
        4000,
      );
    } finally {
      setBlocking(false);
      setShowBlockConfirm(false);
    }
  };

  const calculateAge = (dateOfBirth) => {
    if (!dateOfBirth) return null;
    const birthDate = new Date(dateOfBirth);
    if (isNaN(birthDate.getTime())) return null;
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (
      monthDiff < 0 ||
      (monthDiff === 0 && today.getDate() < birthDate.getDate())
    )
      age--;
    return age >= 0 && age < 150 ? age : null;
  };

  // Gate every photo URL before it reaches thumbnails or the lightbox.
  const safePhotos = useMemo(() => {
    const arr = Array.isArray(profile?.photos) ? profile.photos : [];
    return arr
      .map((p) => {
        const u = p?.url || p?.secure_url;
        const s = safeMediaUrl(u);
        return s ? { ...p, url: s } : null;
      })
      .filter(Boolean);
  }, [profile?.photos]);

  const getPrimaryIndex = (list) => {
    if (!Array.isArray(list) || list.length === 0) return 0;
    const i = list.findIndex((p) => p?.isPrimary);
    return i === -1 ? 0 : i;
  };

  const getLocation = (location) => {
    if (!location) return "";
    if (typeof location === "object")
      return [
        sanitizeText(location.city, 60),
        sanitizeText(location.country, 60),
      ]
        .filter(Boolean)
        .join(", ");
    return sanitizeText(location, 120);
  };

  if (loading) {
    return (
      <>
        <SEO
          title="Loading Profile..."
          path={`/users/${safeUserId || ""}`}
          noIndex
        />
        <main id="main-content">
          <Loader
            full
            text="Loading profile"
            subtitle="Fetching details..."
            icon="person-fill"
          />
        </main>
      </>
    );
  }

  if (error || !profile) {
    return (
      <>
        <SEO
          title="Profile Not Found"
          path={`/users/${safeUserId || ""}`}
          noIndex
        />
        <main className="container py-5 text-center" id="main-content">
          <div className="display-4 text-muted mb-3" aria-hidden="true">
            <i className="bi bi-person-x"></i>
          </div>
          <h4>{error || "User not found"}</h4>
          <button
            type="button"
            className="btn btn-primary mt-3"
            onClick={handleBack}
          >
            <i className="bi bi-arrow-left me-2" aria-hidden="true"></i>
            Go Back
          </button>
        </main>
      </>
    );
  }

  const age = calculateAge(profile.dateOfBirth);
  const photo = safePhotos[0]?.url || null;
  const primaryIndex = getPrimaryIndex(safePhotos);
  const location = getLocation(profile.location);
  const isBlocked = blockStatus.iBlocked; // blockedMe never reaches render
  const displayName = sanitizeText(profile.name, 60) || "Member";
  const targetId = isValidObjectId(profile._id) ? String(profile._id) : null;

  return (
    <>
      <SEO
        title={`${displayName}${age ? `, ${age}` : ""} — Maya Milan`}
        description={
          profile.bio
            ? sanitizeText(profile.bio, 160)
            : `View ${displayName}'s profile on Maya Milan.`
        }
        path={`/users/${targetId ? encodeURIComponent(targetId) : ""}`}
        image={safeMediaUrl(photo) || undefined}
        noIndex
      />

      <main className="container py-4 py-md-5" id="main-content">
        <div className="row g-4">
          <div className="col-md-5">
            <div className="card border-0 shadow-sm overflow-hidden position-relative">
              <SafeImage
                src={safeCardImg(photo)}
                alt={`${displayName}'s profile photo`}
                className="w-100 user-profile-main-photo"
                onClick={() => setLightboxIndex(primaryIndex)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setLightboxIndex(primaryIndex);
                  }
                }}
                loading="eager"
                style={{ objectFit: "cover" }}
              />
              <div className="position-absolute top-0 end-0 m-3">
                <span
                  className={`badge rounded-pill ${
                    profile.isOnline ? "bg-success" : "bg-secondary"
                  }`}
                >
                  {profile.isOnline ? "Online" : "Offline"}
                </span>
              </div>
            </div>
          </div>

          <div className="col-md-7">
            <div className="card border-0 shadow-sm">
              <div className="card-body p-4">
                <h1 className="fw-bold mb-1">
                  {displayName}
                  {age !== null && (
                    <span className="text-muted fw-normal">, {age}</span>
                  )}
                  {profile.isVerified && (
                    <i
                      className="bi bi-patch-check-fill text-primary ms-2"
                      aria-label="Verified profile"
                      title="Verified"
                    ></i>
                  )}
                </h1>

                {location && (
                  <p className="text-muted mb-1">
                    <i className="bi bi-geo-alt me-1" aria-hidden="true"></i>
                    {location}
                  </p>
                )}
                {profile.occupation && (
                  <p className="text-muted mb-1">
                    <i className="bi bi-briefcase me-1" aria-hidden="true"></i>
                    {sanitizeText(profile.occupation, 60)}
                  </p>
                )}
                {profile.education && (
                  <p className="text-muted mb-3">
                    <i
                      className="bi bi-mortarboard me-1"
                      aria-hidden="true"
                    ></i>
                    {sanitizeText(profile.education, 60)}
                  </p>
                )}

                <hr />

                {profile.bio && (
                  <div className="mb-4">
                    <h5 className="fw-semibold">About Me</h5>
                    <p className="text-muted">
                      {sanitizeText(profile.bio, 2000)}
                    </p>
                  </div>
                )}

                {Array.isArray(profile.interests) &&
                  profile.interests.length > 0 && (
                    <div className="mb-4">
                      <h5 className="fw-semibold">Interests</h5>
                      <div className="d-flex flex-wrap gap-2">
                        {profile.interests
                          .map((i) => sanitizeText(i, 40))
                          .filter(Boolean)
                          .map((interest, i) => (
                            <span
                              key={`ui-${i}`}
                              className="badge bg-primary bg-opacity-10 text-primary px-3 py-2"
                            >
                              {interest}
                            </span>
                          ))}
                      </div>
                    </div>
                  )}

                {profile.relationshipGoal && (
                  <div className="mb-4">
                    <h5 className="fw-semibold">Looking For</h5>
                    <span className="badge bg-success bg-opacity-10 text-success px-3 py-2">
                      {sanitizeText(profile.relationshipGoal, 40)}
                    </span>
                  </div>
                )}

                {profile.gender && (
                  <div className="mb-4">
                    <h5 className="fw-semibold">Gender</h5>
                    <p className="text-muted text-capitalize">
                      {sanitizeText(profile.gender, 40)}
                    </p>
                  </div>
                )}

                <hr />

                {blockStatus.iBlocked && (
                  <div
                    className="alert alert-warning mt-3 mb-2 py-2"
                    role="status"
                  >
                    <i
                      className="bi bi-slash-circle me-2"
                      aria-hidden="true"
                    ></i>
                    You have blocked this user.
                  </div>
                )}
                {/* blockedMe banner intentionally REMOVED (privacy leak) */}

                <div className="d-flex gap-2 flex-wrap">
                  <button
                    type="button"
                    className={`btn flex-fill ${profile.isLiked ? "btn-danger" : "btn-primary"}`}
                    onClick={handleLike}
                    disabled={isBlocked || !targetId}
                    aria-label={
                      profile.isLiked
                        ? `Unlike ${displayName}`
                        : `Like ${displayName}`
                    }
                    aria-pressed={!!profile.isLiked}
                  >
                    <i
                      className={`bi me-2 ${profile.isLiked ? "bi-heartbreak-fill" : "bi-heart-fill"}`}
                      aria-hidden="true"
                    ></i>
                    {profile.isLiked ? "Unlike" : "Like"}
                  </button>

                  {profile.isMatched && !isBlocked && targetId && (
                    <Link
                      to={`/messages?user=${encodeURIComponent(targetId)}`}
                      className="btn btn-success flex-fill"
                      aria-label={`Message ${displayName}`}
                    >
                      <i
                        className="bi bi-chat-heart me-2"
                        aria-hidden="true"
                      ></i>
                      Message
                    </Link>
                  )}
                </div>

                <div className="d-flex gap-2 mt-2">
                  <button
                    type="button"
                    className="btn btn-outline-warning flex-fill"
                    onClick={() => setReportOpen(true)}
                    aria-label={`Report ${displayName}`}
                  >
                    <i className="bi bi-flag me-2" aria-hidden="true"></i>
                    Report
                  </button>
                  <button
                    type="button"
                    className={`btn flex-fill ${
                      blockStatus.iBlocked
                        ? "btn-outline-secondary"
                        : "btn-outline-danger"
                    }`}
                    onClick={() => setShowBlockConfirm(true)}
                    disabled={blocking || !safeUserId}
                    aria-label={
                      blockStatus.iBlocked
                        ? `Unblock ${displayName}`
                        : `Block ${displayName}`
                    }
                  >
                    <i
                      className={`bi me-2 ${blockStatus.iBlocked ? "bi-unlock" : "bi-slash-circle"}`}
                      aria-hidden="true"
                    ></i>
                    {blockStatus.iBlocked ? "Unblock" : "Block"}
                  </button>
                </div>

                {profile.isMatched && (
                  <div
                    className="alert alert-success mt-3 mb-0 text-center"
                    role="status"
                  >
                    <i className="bi bi-heart-fill me-2" aria-hidden="true"></i>
                    You are matched with {displayName}!
                  </div>
                )}
              </div>
            </div>

            {safePhotos.length > 1 && (
              <div className="card border-0 shadow-sm mt-4">
                <div className="card-body p-4">
                  <h5 className="fw-semibold mb-3">More Photos</h5>
                  <div className="row g-2">
                    {safePhotos.map((p, index) => (
                      <div key={p.publicId || p._id || index} className="col-4">
                        <SafeImage
                          src={safeCardImg(p.url)}
                          alt={`${displayName}'s photo ${index + 1}`}
                          className="w-100 rounded user-profile-thumb"
                          onClick={() => setLightboxIndex(index)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setLightboxIndex(index);
                            }
                          }}
                          loading="lazy"
                          style={{ objectFit: "cover" }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {lightboxIndex !== null && safePhotos.length > 0 && (
        <PhotoLightbox
          photos={safePhotos}
          initialIndex={Math.min(lightboxIndex, safePhotos.length - 1)}
          onClose={() => setLightboxIndex(null)}
        />
      )}

      {reportOpen && (
        <div
          className="report-modal-overlay"
          onClick={() => !reporting && setReportOpen(false)}
        >
          <div
            ref={reportModalRef}
            className="report-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h5 id="report-modal-title" className="fw-bold mb-0">
                <i
                  className="bi bi-flag-fill text-warning me-2"
                  aria-hidden="true"
                ></i>
                Report {displayName}
              </h5>
              <button
                type="button"
                className="btn btn-light btn-sm rounded-circle"
                onClick={() => setReportOpen(false)}
                aria-label="Close report dialog"
              >
                <i className="bi bi-x-lg" aria-hidden="true"></i>
              </button>
            </div>

            <p className="text-muted small">
              Tell us what's wrong. Our moderation team will review this report.
            </p>

            <label
              htmlFor="report-message"
              className="form-label small fw-semibold"
            >
              Reason for reporting
            </label>
            <textarea
              ref={reportTextareaRef}
              id="report-message"
              className="form-control mb-3"
              rows={4}
              maxLength={500}
              placeholder="e.g. Fake profile, abusive messages, inappropriate photos..."
              value={reportMessage}
              onChange={(e) => setReportMessage(e.target.value)}
            ></textarea>

            <div className="d-flex gap-2">
              <button
                type="button"
                className="btn btn-outline-secondary flex-fill"
                onClick={() => setReportOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-warning flex-fill"
                onClick={handleReport}
                disabled={
                  reporting ||
                  sanitizeMultilineText(reportMessage, 500).length < 10
                }
              >
                {reporting ? (
                  <>
                    <span
                      className="spinner-border spinner-border-sm me-2"
                      aria-hidden="true"
                    ></span>
                    Sending...
                  </>
                ) : (
                  <>
                    <i className="bi bi-send me-2" aria-hidden="true"></i>
                    Submit Report
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={showBlockConfirm}
        title={
          blockStatus.iBlocked
            ? `Unblock ${displayName}?`
            : `Block ${displayName}?`
        }
        message={
          blockStatus.iBlocked
            ? "They will be able to see your profile and send you messages again."
            : "They won't be able to see your profile, send you messages, or match with you. You can unblock them anytime."
        }
        confirmText={blockStatus.iBlocked ? "Unblock" : "Block"}
        cancelText="Cancel"
        danger={!blockStatus.iBlocked}
        icon={blockStatus.iBlocked ? "bi-unlock-fill" : "bi-slash-circle-fill"}
        onCancel={() => setShowBlockConfirm(false)}
        onConfirm={handleBlock}
      />
    </>
  );
}

export default UserProfile;
