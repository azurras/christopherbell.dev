"""Browser actions use the same forms, links and controls as site visitors."""
import json
import re
from secrets import token_hex
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect


def visit(page, path, **parameters):
    response = page.goto(path.format(**parameters))
    if not response.ok:
        raise RuntimeError("Page failed to load")


def status(page, path, expected, **parameters):
    response = page.request.get(path.format(**parameters), max_redirects=0)
    if response.status != expected:
        raise RuntimeError(f"Expected {expected}, received {response.status}")


def tools(session, page):
    visit(page, "/")
    expect(page.locator('.home-tool-card[href="/void"]')).to_be_visible()
    expect(page.locator('.home-tool-card[href="/zip-coordinates"]')).to_have_count(0)
    expect(page.locator('.home-tool-card[href="/vin-decoder"]')).to_have_count(0)
    expect(page.locator('.home-tool-card[href="/site-monitor"]')).to_have_count(0)
    visit(page, "/zip-coordinates")
    expect(page).to_have_url(session.origin + "/zip-coordinates")
    page.fill("#zipCoordinateInput", "abc")
    page.click("#zipCoordinateButton")
    expect(page.locator("#zipCoordinateAlert")).to_contain_text("five-digit ZIP")
    session.capture(page, "zip-validation")
    visit(page, "/vin-decoder")
    page.fill("#vinInput", "invalid")
    page.click("#vinDecodeButton")
    expect(page.locator("#vinInput:invalid")).to_be_visible()
    visit(page, "/canes-box-tracker/")
    expect(page.locator("#canesBoxTitle")).to_be_visible()
    visit(page, "/site-monitor")
    expect(page.locator("#monitorSignedOut")).to_be_visible()
    session.capture(page, "guest-monitor")


def content(session, page):
    for path, title in (("/blog", "Blog"), ("/photos", "Photography"),
                        ("/photos/usage", "Usage"), ("/thebell", "The Bell"),
                        ("/thebell/tony", "Tony")):
        session.step = path
        visit(page, path)
        expect(page).to_have_title(re.compile(title))
        expect(page.locator("body")).to_contain_text(re.compile(r"\S"))
    session.capture(page, "tony")


def retired(session, page):
    status(page, "/software-handoff-kit", 410)
    status(page, "/software-handoff-kit/preview", 410)


def lunch(session, page):
    visit(page, "/wfl")
    expect(page.locator("#lunchTitle")).to_be_visible()
    visit(page, "/wfl/favorites")
    expect(page.locator("body")).to_contain_text("Favorite Restaurants")
    visit(page, "/wfl/top-rated")
    expect(page).to_have_url(session.origin + "/wfl/top-liked")
    expect(page.locator("body")).to_contain_text("Top 10 Liked Restaurants")
    status(page, "/wfl/restaurants/{restaurantId}", 404, restaurantId="missing")
    session.capture(page, "rankings")


def login(session, page, credentials=None):
    session.step = "sign in"
    if credentials is None:
        credentials = json.loads(session.admin.read_text(encoding="utf-8-sig"))
    visit(page, "/login")
    page.fill("#email", credentials["email"])
    page.fill("#password", credentials["password"])
    page.click("#loginBtn")
    page.wait_for_url(session.origin + "/")
    session.step = "signed in"


def register(session, page):
    session.step = "register"
    name = "map" + token_hex(4)
    fields = dict(username=name, email=name + "@example.test", firstName="Feature",
                  lastName="Map", password="Test!2" + token_hex(10) + "z")
    visit(page, "/signup")
    for key, value in fields.items():
        page.fill("#" + key, value)
    page.click("#signupBtn")
    page.wait_for_url("**/login**")
    login(session, page, fields)
    return name


def account(session, page):
    visit(page, "/void/login")
    expect(page).to_have_title("Void | Login")
    visit(page, "/void/signup")
    expect(page).to_have_title("Void | Sign Up")
    visit(page, "/forgot-password")
    expect(page.locator("#forgotPasswordForm")).to_be_visible()
    visit(page, "/reset-password")
    expect(page.locator("#resetPasswordForm")).to_have_count(1)
    name = register(session, page)
    visit(page, "/profile")
    expect(page.locator("#profileHandle")).to_contain_text(name)
    visit(page, "/u/{username}", username=name)
    expect(page).to_have_title(re.compile(name))
    session.capture(page, "public-profile")


def restricted(session, page):
    page.goto("/messages")
    page.wait_for_url("**/login**")
    page.goto("/back-office")
    page.wait_for_url("**/404")
    expect(page.locator("#tab-users")).to_have_count(0)
    session.capture(page, "admin-denied")


def social(session, page):
    login(session, page)
    visit(page, "/void/explore")
    expect(page.locator("#voidExploreTitle")).to_be_visible()
    visit(page, "/void/topic/{topic}", topic="testing")
    expect(page.locator("#voidTopicTitle")).to_contain_text("#testing")
    visit(page, "/void")
    text = "Feature check " + token_hex(5)
    page.fill("#postText", text)
    with page.expect_response(lambda response: response.request.method == "POST"
                              and response.url.endswith("/create")) as created:
        page.click("#postBtn")
    if created.value.status != 201:
        raise RuntimeError("Post rejected")
    post_id = created.value.json()["payload"]["id"]
    expect(page.locator("#feedList")).to_contain_text(text)
    visit(page, "/p/{postId}", postId=post_id)
    expect(page.locator("#rootPost")).to_contain_text(text)
    visit(page, "/report?postId={postId}", postId=post_id)
    expect(page.locator("#reportPostText")).to_contain_text(text)
    session.capture(page, "report-preview")


def messages(session, page):
    recipient = session.page()
    name = register(session, recipient)
    login(session, page)
    visit(page, "/messages")
    page.fill("#recipientHandle", name)
    page.click("#newConversationForm button[type=submit]")
    message = "Direct message " + token_hex(5)
    page.fill("#messageText", message)
    page.click("#sendMessageBtn")
    expect(page.locator("#messageList")).to_contain_text(message)
    visit(recipient, "/messages")
    recipient.locator("#conversationList .conversation-row").filter(has_text=message).click()
    expect(recipient.locator("#messageList")).to_contain_text(message)
    session.capture(recipient, "received")


def notifications(session, page):
    login(session, page)
    with page.expect_response(lambda response: urlsplit(response.url).path.startswith(
            "/api/notifications/") and "size=" in response.url) as first:
        visit(page, "/notifications")
    response = first.value
    if response.status != 200 or "cursor" in parse_qs(urlsplit(response.url).query, keep_blank_values=True):
        raise RuntimeError("First notification request failed")
    expect(page.locator("#notificationsList .notifications-empty-state, "
                        "#notificationsList .notification-center-item").first).to_be_visible()
    session.capture(page, "first-page-200-no-cursor")


def admin(session, page):
    login(session, page)
    visit(page, "/back-office")
    page.click("#tab-users")
    expect(page.locator("body")).to_contain_text("User Queue")
    expect(page.locator("body")).to_contain_text("@candidate-admin")
    visit(page, "/command-center")
    expect(page).to_have_url(session.origin + "/back-office#command-center")
    expect(page.locator("#commandLogQuery")).to_be_visible()
    session.capture(page, "command-center")


def shared(session, page):
    login(session, page)
    visit(page, "/shared")
    folder = "Map" + token_hex(5)
    page.get_by_text("New folder", exact=True).click()
    expect(page.locator("#uiPromptDialog")).to_be_visible()
    page.fill("#uiPromptInput", folder)
    page.click("#uiPromptConfirmBtn")
    link = page.get_by_text(folder, exact=True)
    expect(link).to_be_visible()
    page.reload()
    expect(link).to_be_visible()
    session.capture(page, "folder-reload")


def music(session, page):
    login(session, page)
    visit(page, "/music")
    expect(page.locator("#music-library")).to_be_visible()
    page.fill("#music-search-query", "unknown" + token_hex(4))
    page.press("#music-search-query", "Enter")
    expect(page.locator("#music-count")).to_contain_text("0 tracks")
    expect(page.locator("#music-results")).to_contain_text("No tracks matched")
    session.capture(page, "empty-search")


def join(page):
    name = "Map" + token_hex(4)
    visit(page, "/survive")
    page.fill("#surviveName", name)
    page.click("#surviveJoin button[type=submit]")
    expect(page.locator("#surviveWorldCanvas")).to_be_visible(timeout=15000)
    expect(page.locator("#surviveHudName")).to_contain_text(name)
    expect(page.locator("#surviveWorldConnection")).to_contain_text("Live island", timeout=10000)
    return name


def target(session, page):
    join(page)
    page.locator("#surviveWorldCanvas").focus()
    page.keyboard.down("w")
    try:
        page.locator("[data-selected]:visible").first.wait_for(timeout=8000)
    finally:
        page.keyboard.up("w")
    page.keyboard.press("F8")
    selected = page.locator("[data-selected=true]")
    expect(selected.first).to_be_visible()
    session.capture(page, "field-target")
    page.keyboard.press("Escape")
    expect(selected).to_have_count(0)


def party(session, page):
    other = session.page()
    leader = join(page)
    member = join(other)
    for player in (page, other):
        player.locator("#surviveMainMenu > summary").click()
        player.locator('summary:text-is("Party")').click()
    page.select_option("#survivePartyRecipient", label=member, timeout=12000)
    page.click("#survivePartyForm button")
    other.click("[data-party-command=ACCEPT]", timeout=12000)
    for player, partner in ((page, member), (other, leader)):
        expect(player.locator("#surviveHudPartnerName")).to_have_text(partner, timeout=12000)
        expect(player.locator("#surviveHudPartnerHealth")).to_contain_text(re.compile(r"HP [1-9]\d*/\d+"))
        session.capture(player, "partner-" + partner)
    other.click("[data-party-command=LEAVE]")
    for player in (page, other):
        expect(player.locator("#surviveHudPartner")).to_be_hidden(timeout=12000)


CASES = {action.__name__: action for action in (
    tools, content, retired, lunch, account, restricted, social, messages,
    notifications, admin, shared, music, target, party
)}
