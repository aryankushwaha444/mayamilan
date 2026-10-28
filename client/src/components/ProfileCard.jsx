// client/src/components/ProfileCard.jsx
import { useMemo, memo, useState } from "react";
import { Link } from "react-router-dom";
import SafeImage from "./SafeImage.jsx";
import {
  safeCardImg,
  isValidObjectId,
  sanitizeText,
} from "../utils/mediaSecurity";

function calculateAge(dateOfBirth) {
  if (!dateOfBirth) return null;
  const birthDate = new Date(dateOfBirth);
  if (isNaN(birthDate.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDifference = today.getMonth() - birthDate.getMonth();
  if (
    monthDifference < 0 ||
    (monthDifference === 0 && today.getDate() < birthDate.getDate())
  ) {
    age--;
  }
  return age >= 0 && age < 150 ? age : null;
}

function formatRelationshipGoal(goal) {
  const labels = {
    serious: "Serious Relationship",
    marriage: "Marriage",
    casual: "Casual Dating",
    friendship: "Friendship",
    "not-sure": "Not Sure",
  };
  return labels[goal] || goal;
}

function ProfileCard({ user, onLike, onPass }) {
  const [isProcessing, setIsProcessing] = useState(false);

  const safeUserId = isValidObjectId(user?._id) ? String(user._id) : null;
  const displayName = sanitizeText(user?.name, 60) || "User";
  const age = useMemo(
    () => calculateAge(user?.dateOfBirth),
    [user?.dateOfBirth],
  );

  const primaryPhoto =
    user?.photos?.find((photo) => photo?.isPrimary) || user?.photos?.[0];

  const city = sanitizeText(user?.location?.city, 60);
  const country = sanitizeText(user?.location?.country, 60);
  const occupation = sanitizeText(user?.occupation, 60);
  const goal = sanitizeText(user?.relationshipGoal, 40);
  const bio = sanitizeText(user?.bio, 300);
  const interests = Array.isArray(user?.interests)
    ? user.interests.map((i) => sanitizeText(i, 40)).filter(Boolean)
    : [];

  const handleLike = async () => {
    if (isProcessing || !safeUserId) return;
    setIsProcessing(true);
    try {
      await onLike?.(user);
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePass = async () => {
    if (isProcessing) return;
    setIsProcessing(true);
    try {
      await onPass?.(user);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="card border-0 shadow-sm h-100 profile-discovery-card">
      <div className="position-relative discovery-image-container">
        <SafeImage
          src={safeCardImg(primaryPhoto?.url)}
          alt={`${displayName}'s profile`}
          loading="lazy"
          decoding="async"
          className="card-img-top discovery-profile-image"
          style={{ objectFit: "cover" }}
        />

        {user?.isOnline && (
          <span
            className="position-absolute top-0 end-0 m-3 badge rounded-pill bg-success d-flex align-items-center gap-1"
            aria-label="User is online"
          >
            <span className="visually-hidden">Online</span>
            <span
              style={{
                width: "8px",
                height: "8px",
                borderRadius: "50%",
                backgroundColor: "white",
                display: "inline-block",
              }}
            ></span>
            Online
          </span>
        )}
      </div>

      <div className="card-body d-flex flex-column p-4">
        <h5 className="card-title mb-1">
          {displayName}
          {age !== null && (
            <span
              className="fw-normal text-muted"
              aria-label={`${age} years old`}
            >
              {" "}
              · {age}
            </span>
          )}
        </h5>

        {(city || country) && (
          <p className="text-muted small mb-2">
            <i className="bi bi-geo-alt me-1" aria-hidden="true"></i>
            {[city, country].filter(Boolean).join(", ")}
          </p>
        )}

        {occupation && (
          <p className="small mb-2">
            <i className="bi bi-briefcase me-1" aria-hidden="true"></i>
            {occupation}
          </p>
        )}

        {goal && (
          <span className="badge bg-light text-dark align-self-start mb-3">
            {formatRelationshipGoal(goal)}
          </span>
        )}

        {bio && <p className="text-muted small discovery-bio">{bio}</p>}

        {interests.length > 0 && (
          <div className="mb-3" aria-label="Interests">
            {interests.slice(0, 4).map((interest, i) => (
              <span
                key={`int-${i}`}
                className="badge rounded-pill bg-light text-dark me-1 mb-1"
              >
                {interest}
              </span>
            ))}
            {interests.length > 4 && (
              <span className="badge rounded-pill bg-light text-dark me-1 mb-1">
                +{interests.length - 4}
              </span>
            )}
          </div>
        )}

        <div
          className="mt-auto d-flex gap-2"
          role="group"
          aria-label="Profile actions"
        >
          <button
            type="button"
            className="btn btn-outline-secondary flex-fill"
            onClick={handlePass}
            disabled={isProcessing}
            title="Pass"
            aria-label={`Pass on ${displayName}`}
          >
            <i className="bi bi-x-lg" aria-hidden="true"></i>
          </button>

          {safeUserId ? (
            <Link
              to={`/users/${encodeURIComponent(safeUserId)}`}
              className="btn btn-outline-primary flex-fill"
              title="View Profile"
              aria-label={`View ${displayName}'s full profile`}
            >
              <i className="bi bi-person" aria-hidden="true"></i>
            </Link>
          ) : (
            <button
              type="button"
              className="btn btn-outline-secondary flex-fill"
              disabled
              aria-label={`Profile unavailable for ${displayName}`}
            >
              <i className="bi bi-person" aria-hidden="true"></i>
            </button>
          )}

          <button
            type="button"
            className={`btn flex-fill ${user?.isLiked ? "btn-danger" : "btn-primary"}`}
            onClick={handleLike}
            disabled={isProcessing || !safeUserId}
            title={user?.isLiked ? "Unlike" : "Like"}
            aria-label={
              user?.isLiked ? `Unlike ${displayName}` : `Like ${displayName}`
            }
            aria-pressed={!!user?.isLiked}
          >
            <i
              className={`bi ${
                user?.isLiked ? "bi-heartbreak-fill" : "bi-heart-fill"
              }`}
              aria-hidden="true"
            ></i>
          </button>
        </div>
      </div>
    </div>
  );
}

function areEqual(prevProps, nextProps) {
  const p = prevProps.user;
  const n = nextProps.user;
  if (!p || !n) return p === n;
  return (
    p._id === n._id &&
    p.name === n.name &&
    p.isLiked === n.isLiked &&
    p.isOnline === n.isOnline &&
    (p.photos?.length || 0) === (n.photos?.length || 0)
  );
}

export default memo(ProfileCard, areEqual);
