"""
backend/routes/__init__.py
─────────────────────────────────────────────────────────────────────────────
Routes package for the AUREA Flask backend.

Call register_lolo_routes(app) in app.py after creating the Flask instance.
─────────────────────────────────────────────────────────────────────────────
"""

from flask import Flask


def register_lolo_routes(app: Flask) -> None:
    """
    Register all LOLO AUREA route blueprints on the Flask app.
    Blueprints are imported here (not at module level) to avoid circular imports.
    """

    # ── Phase 2: Chat + Health ────────────────────────────────────────────────
    from routes.chat import lolo_chat_bp
    app.register_blueprint(lolo_chat_bp)
    print("[LOLO] Registered blueprint: /api/lolo/chat, /api/lolo/health")

    # ── Phase 6: Memory ───────────────────────────────────────────────────────
    from routes.memory import lolo_memory_bp
    app.register_blueprint(lolo_memory_bp)
    print("[LOLO] Registered blueprint: /api/lolo/memory")

    # ── Phase 7–8: Speech (TTS / STT) ────────────────────────────────────────
    from routes.speech import lolo_speech_bp
    app.register_blueprint(lolo_speech_bp)
    print("[LOLO] Registered blueprint: /api/lolo/speech")

    # ── Phase 11: Avatar Emotion ──────────────────────────────────────────────
    from routes.avatar import lolo_avatar_bp
    app.register_blueprint(lolo_avatar_bp)
    print("[LOLO] Registered blueprint: /api/lolo/avatar")

    from routes.benefit_applications import benefit_applications_bp
    app.register_blueprint(benefit_applications_bp)
    print("[AUREA] Registered blueprint: /api/benefit-applications")

    from routes.osca_chat import osca_chat_bp
    app.register_blueprint(osca_chat_bp)
    print("[AUREA] Registered blueprint: /api/chat")

        # ── Movie Center ────────────────────────────────────────────────────────
        
    from routes.movie_center import movie_center_bp
    app.register_blueprint(movie_center_bp)
    print("[AUREA] Registered blueprint: /api/movie-center")

    from routes.medicine_requests import medicine_requests_bp
    app.register_blueprint(medicine_requests_bp)
    print("[AUREA] Registered blueprint: /api/medicine-requests")

    from routes.senior_citizen_records import senior_records_bp
    app.register_blueprint(senior_records_bp)
    print("[AUREA] Registered blueprint: /api/admin/senior-records")
