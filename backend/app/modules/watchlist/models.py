import uuid

from sqlalchemy import CheckConstraint, ForeignKey, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin


class WatchPin(Base, TimestampMixin):
    """A stock the trader pinned. It is the symbol, not one call."""

    __tablename__ = "watch_pins"
    __table_args__ = (
        UniqueConstraint("user_id", "symbol", "exchange", name="uq_watch_pins_user_symbol"),
        CheckConstraint("char_length(symbol) > 0", name="symbol"),
        CheckConstraint("exchange IN ('NSE', 'BSE')", name="exchange"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    symbol: Mapped[str] = mapped_column(String(32), nullable=False)
    exchange: Mapped[str] = mapped_column(String(16), nullable=False)
