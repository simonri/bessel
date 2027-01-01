from fastapi import APIRouter

from api.activity.endpoints import router as activity_router
from api.addresses.endpoints import router as addresses_router
from api.agent_usage.endpoints import router as agent_usage_router
from api.assistant_notes.endpoints import router as assistant_notes_router
from api.auth.endpoints import router as auth_router
from api.avanza.endpoints import router as avanza_router
from api.bank_accounts.endpoints import router as bank_accounts_router
from api.briefing.endpoints import router as briefing_router
from api.calendars.endpoints import router as calendars_router
from api.categories.endpoints import router as categories_router
from api.contacts.endpoints import router as contacts_router
from api.counters.endpoints import router as counters_router
from api.days.endpoints import router as days_router
from api.devices.endpoints import router as devices_router
from api.diagnostics.endpoints import router as diagnostics_router
from api.documents.endpoints import router as documents_router
from api.focus.endpoints import router as focus_router
from api.goals.endpoints import router as goals_router
from api.gym.endpoints import router as gym_router
from api.healthkit.endpoints import router as healthkit_router
from api.ingest_tokens.endpoints import router as ingest_tokens_router
from api.investments.endpoints import router as investments_router
from api.klarna.endpoints import router as klarna_router
from api.location_history.endpoints import router as location_history_router
from api.lookups.endpoints import router as lookups_router
from api.mail.endpoints import router as mail_router
from api.mcp.endpoints import router as mcp_router
from api.memory.endpoints import router as memory_router
from api.montrose.endpoints import router as montrose_router
from api.moods.endpoints import router as moods_router
from api.notifications.endpoints import router as notifications_router
from api.open_banking.endpoints import router as open_banking_router
from api.page_visits.endpoints import router as page_visits_router
from api.places.endpoints import router as places_router
from api.prepared.endpoints import router as prepared_router
from api.projects.endpoints import router as projects_router
from api.questions.endpoints import router as questions_router
from api.recipes.endpoints import router as recipes_router
from api.recurring.endpoints import router as recurring_router
from api.search.endpoints import router as search_router
from api.subscriptions.endpoints import router as subscriptions_router
from api.tasks.endpoints import router as tasks_router
from api.time_tracking.endpoints import router as time_tracking_router
from api.timeline.endpoints import router as timeline_router
from api.transactions.endpoints import router as transactions_router
from api.weather.endpoints import router as weather_router
from api.whatsapp.endpoints import router as whatsapp_router

router = APIRouter(prefix="/v1")

router.include_router(auth_router)
router.include_router(activity_router)
router.include_router(agent_usage_router)
router.include_router(addresses_router)
router.include_router(assistant_notes_router)
router.include_router(focus_router)
router.include_router(questions_router)
router.include_router(briefing_router)
router.include_router(page_visits_router)
router.include_router(prepared_router)
router.include_router(lookups_router)
router.include_router(subscriptions_router)
router.include_router(moods_router)
router.include_router(whatsapp_router)
router.include_router(memory_router)
router.include_router(bank_accounts_router)
router.include_router(avanza_router)
router.include_router(montrose_router)
router.include_router(mcp_router)
router.include_router(calendars_router)
router.include_router(mail_router)
router.include_router(contacts_router)
router.include_router(open_banking_router)
router.include_router(categories_router)
router.include_router(counters_router)
router.include_router(goals_router)
router.include_router(devices_router)
router.include_router(diagnostics_router)
router.include_router(gym_router)
router.include_router(healthkit_router)
router.include_router(ingest_tokens_router)
router.include_router(investments_router)
router.include_router(location_history_router)
router.include_router(notifications_router)
router.include_router(places_router)
router.include_router(projects_router)
router.include_router(recipes_router)
router.include_router(recurring_router)
router.include_router(search_router)
router.include_router(tasks_router)
router.include_router(time_tracking_router)
router.include_router(timeline_router)
router.include_router(days_router)
router.include_router(transactions_router)
router.include_router(documents_router)
router.include_router(weather_router)
router.include_router(klarna_router)
