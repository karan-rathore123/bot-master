import mongoose from 'mongoose';

const conversationSchema = new mongoose.Schema(
  {
    userKey: { type: String, required: true, unique: true },
    messages: [{ _id: false, role: { type: String, enum: ['user', 'model'] }, text: String }],
  },
  { timestamps: true },
);

const reminderSchema = new mongoose.Schema(
  {
    userKey: { type: String, required: true, index: true },
    platform: { type: String, required: true },
    chatId: { type: String, required: true },
    text: { type: String, required: true, maxlength: 1000 },
    remindAt: { type: Date, required: true },
    status: { type: String, enum: ['pending', 'sending', 'sent', 'failed', 'cancelled'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    claimedAt: Date,
    sentAt: Date,
    lastError: String,
  },
  { timestamps: true },
);
reminderSchema.index({ status: 1, remindAt: 1 });

// When each user last wrote to the bot. WhatsApp needs this for its 24-hour reply window.
const contactSchema = new mongoose.Schema({
  userKey: { type: String, required: true, unique: true },
  lastSeenAt: { type: Date, required: true },
});

function toPlain(doc) {
  if (!doc) return doc;
  const { _id, __v, ...rest } = doc.toObject ? doc.toObject() : doc;
  return { id: String(_id), ...rest };
}

export async function createMongoStore(uri) {
  const conn = await mongoose.createConnection(uri).asPromise();
  const Conversation = conn.model('Conversation', conversationSchema);
  const Reminder = conn.model('Reminder', reminderSchema);
  const Contact = conn.model('Contact', contactSchema);

  return {
    kind: 'mongo',
    async close() {
      await conn.close();
    },

    conversations: {
      async get(userKey) {
        const doc = await Conversation.findOne({ userKey }).lean();
        return doc ? doc.messages : [];
      },
      async append(userKey, messages, limit) {
        await Conversation.updateOne(
          { userKey },
          { $push: { messages: { $each: messages, $slice: -Math.max(limit, 0) } } },
          { upsert: true },
        );
      },
      async clear(userKey) {
        await Conversation.deleteOne({ userKey });
      },
    },

    contacts: {
      async touch(userKey, at) {
        await Contact.updateOne({ userKey }, { lastSeenAt: at }, { upsert: true });
      },
      async lastSeen(userKey) {
        const doc = await Contact.findOne({ userKey }).lean();
        return doc ? doc.lastSeenAt : null;
      },
    },

    reminders: {
      async create(data) {
        return toPlain(await Reminder.create(data));
      },
      async listPending(userKey) {
        const docs = await Reminder.find({ userKey, status: 'pending' }).sort({ remindAt: 1 }).lean();
        return docs.map(toPlain);
      },
      async countPending(userKey) {
        return Reminder.countDocuments({ userKey, status: 'pending' });
      },
      async cancel(userKey, id) {
        if (!mongoose.isValidObjectId(id)) return false;
        const res = await Reminder.updateOne({ _id: id, userKey, status: 'pending' }, { status: 'cancelled' });
        return res.modifiedCount === 1;
      },
      // `platforms` limits this copy of the bot to the apps it runs, so two copies
      // (say Discord on one host, Telegram and WhatsApp on another) can share the database.
      async claimDue(now, limit, platforms) {
        // Claim one at a time with an atomic update so two bot instances never send the same reminder.
        const claimed = [];
        for (let i = 0; i < limit; i += 1) {
          const doc = await Reminder.findOneAndUpdate(
            { status: 'pending', remindAt: { $lte: now }, ...(platforms ? { platform: { $in: platforms } } : {}) },
            { status: 'sending', claimedAt: now },
            { sort: { remindAt: 1 }, returnDocument: 'after' },
          ).lean();
          if (!doc) break;
          claimed.push(toPlain(doc));
        }
        return claimed;
      },
      async markSent(id) {
        await Reminder.updateOne({ _id: id }, { status: 'sent', sentAt: new Date() });
      },
      async markFailed(id, error, maxAttempts) {
        const doc = await Reminder.findByIdAndUpdate(
          id,
          { $inc: { attempts: 1 }, lastError: String(error).slice(0, 500) },
          { returnDocument: 'after' },
        );
        if (doc) {
          doc.status = doc.attempts >= maxAttempts ? 'failed' : 'pending';
          await doc.save();
        }
      },
      async releaseStuck(olderThan) {
        await Reminder.updateMany({ status: 'sending', claimedAt: { $lt: olderThan } }, { status: 'pending' });
      },
    },
  };
}
