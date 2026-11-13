import mongoose from "mongoose";
const schema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    token: { type: String, required: true, unique: true }, // ExponentPushToken[...]
    platform: { type: String, enum: ["ios", "android"], required: true },
    isActive: { type: Boolean, default: true },
    lastSuccessAt: { type: Date, default: null },
    lastFailureAt: { type: Date, default: null },
    failureReason: { type: String, default: null },
  },
  { timestamps: true },
);
schema.index(
  { lastFailureAt: 1 },
  {
    expireAfterSeconds: 30 * 24 * 60 * 60,
    partialFilterExpression: { isActive: false, lastFailureAt: { $ne: null } },
  },
);
export default mongoose.model("MobilePushToken", schema);
