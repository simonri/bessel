#if DEBUG
import Foundation

/// Made-up places, recipes, money, health and gym. Nothing real goes here either.
extension PreviewData {
    private static let salary = id(810)
    private static let card = id(811)
    private static let payLater = id(819)
    private static let savings = id(812)
    private static let funds = id(813)

    static func pagesAnswer(_ path: String, long: Bool, empty: Bool) -> Any? {
        switch path {
        case "/v1/places": page(empty ? [] : places(long))
        case "/v1/recipes": page(empty ? [] : recipes(long))
        case "/v1/bank-accounts/overview": ["accounts": empty ? [] : accounts(long), "totals": empty ? [] : totals] as JSON
        case "/v1/transactions/summary": summary(long, empty: empty)
        case "/v1/investments/accounts": ["items": empty ? [] : investmentAccounts(long)]
        case "/v1/investments/holdings": ["items": empty ? [] : holdings(long)]
        case "/v1/categories": page(categories)
        case "/v1/transactions": page(empty ? [] : transactions(long))
        case "/v1/gym/exercises": ["exercises": empty ? [] : exercises(long)]
        case "/v1/healthkit/summary": health
        case "/v1/healthkit/workouts": page(empty ? [] : workouts)
        default: nil
        }
    }

    // MARK: - Places

    private static func places(_ long: Bool) -> [JSON] {
        [
            place(1, long ? "The little bakery with the green door and the courtyard at the back" : "Green Door Bakery", "bakery", "Example Street 1, \(long ? "Llanfairpwllgwyngyll" : "Copenhagen")"),
            place(2, "Harbour Sauna", "park", "Example Quay 4, Gothenburg"),
            place(3, "Museum of Clocks", "museum", "Example Square 9, Vienna"),
            place(4, "Pasta Example", "restaurant", "Example Road 12, Stockholm", rating: 5),
        ]
    }

    private static func place(_ number: Int, _ name: String, _ category: String, _ address: String, rating: Int? = nil) -> JSON {
        [
            "created_at": iso(date(number)), "modified_at": null, "id": id(820 + number), "name": name, "address": address, "country": null,
            "latitude": 10.0, "longitude": 10.0, "google_place_id": null, "plus_code": null, "status": rating == nil ? "want_to_go" : "visited",
            "rating": orNull(rating), "visited_at": orNull(rating.map { _ in iso(date(3)) }), "review": null, "category": category,
            "tags": null, "photo_url": null, "website": "https://example.com", "phone": "070-123 45 67",
        ]
    }

    // MARK: - Recipes

    private static func recipes(_ long: Bool) -> [JSON] {
        [
            recipe(1, long ? "Slowly roasted root vegetables with browned butter, hazelnuts and a lot of thyme" : "Roasted roots", "main"),
            recipe(2, "Cinnamon buns", "dessert"),
            recipe(3, "Tomato soup", "main"),
            recipe(4, "Cucumber salad", "other"),
        ]
    }

    private static func recipe(_ number: Int, _ title: String, _ type: String) -> JSON {
        let ingredients: [JSON] = [
            ["amount": 800.0, "unit": "g", "name": "carrots and parsnips", "note": "in large pieces"],
            ["amount": 50.0, "unit": "g", "name": "butter", "note": null],
            ["amount": null, "unit": null, "name": "Salt and pepper", "note": null],
        ]
        let steps: [JSON] = [
            ["title": "Roast", "text": "Spread everything on a tray and roast until golden at the edges.", "time_label": "40 min", "callouts": [["kind": "tip", "label": null, "text": "Leave space between the pieces."] as JSON]],
            ["title": null, "text": "Brown the butter and pour it over.", "time_label": null, "callouts": [] as [JSON]],
        ]
        return [
            "created_at": iso(date(number)), "modified_at": null, "id": id(830 + number), "title": title, "content": "", "recipe_type": type,
            "structured": true, "last_cooked_on": null, "cook_count": 0,
            "body": [
                "intro": "Good on its own, better the day after.", "yield_text": "4 servings", "total_minutes": number * 25, "active_minutes": 15,
                "ingredient_groups": [["title": "For the tray", "items": ingredients] as JSON], "steps": steps,
                "sections": [["title": "To keep", "text": "Three days in the fridge."] as JSON],
            ] as JSON,
        ]
    }

    // MARK: - Money

    private static func accounts(_ long: Bool) -> [JSON] {
        [
            account(salary, long ? "The everyday account that everything is paid from" : "Everyday", "checking", 1_845_300),
            account(savings, "Rainy days", "savings", 12_500_000),
            account(funds, "Funds", "isk", 210_000, holdings: 28_740_000),
            account(card, "Card", "credit_card", -312_450, issue: ["kind": "sync_failed", "day": null, "source_balance": null, "detail": null]),
            account(payLater, "Pay later", "credit_card", -84_900, source: "klarna", issue: ["kind": "import_due", "day": "2026-01-02", "source_balance": null, "detail": null]),
        ]
    }

    private static func account(_ accountID: String, _ name: String, _ subtype: String, _ balance: Int, holdings: Int? = nil, source: String = "bank", issue: JSON? = nil) -> JSON {
        [
            "created_at": iso(date(1)), "modified_at": null, "id": accountID, "name": name, "currency": "SEK", "base_balance": 0, "subtype": subtype,
            "is_business": false, "include_in_net_worth": true, "current_balance": balance, "group": "bank",
            "source": ["kind": source, "label": source == "klarna" ? "Klarna pay later" : "Example Bank", "logo": null, "synced_at": null, "access_until": null, "import_bank": null, "issue": orNull(issue), "problem": null] as JSON,
            "bank_balance": null, "balance_drift": null, "holdings_value": orNull(holdings), "first_transaction": null, "last_transaction": null,
            "transaction_count": 12, "history": [] as [JSON],
        ]
    }

    private static let totals: [JSON] = [
        ["owner": "personal", "currency": "SEK", "cash": 14_555_300, "investments": 28_740_000, "debt": 397_350, "net": 42_897_950],
    ]

    private static let categories: [JSON] = [
        category(1, "Groceries", "#7CB98B", in: 4), category(2, "Eating out", "#F2A25C", in: 4), category(3, "Salary", "#6FA8E8", income: true),
        category(4, "Food", "#7CB98B"), category(5, "Home", "#B79A84"), category(6, "Rent", "#B79A84", in: 5), category(7, "Electricity", "#F0CF65", in: 5),
        category(8, "Home insurance", "#E8B4C8", in: 5), category(9, "Zorbing and other things nobody has an icon for", "#C3A6E8"),
    ]

    private static func category(_ number: Int, _ name: String, _ color: String, in group: Int? = nil, income: Bool = false) -> JSON {
        [
            "created_at": iso(date(1)), "modified_at": null, "id": id(840 + number), "name": name, "slug": name.lowercased(), "color": color,
            "excluded": false, "income": income, "parent_id": orNull(group.map { id(840 + $0) }), "transaction_count": 4, "rule_count": 0,
        ]
    }

    private static func transactions(_ long: Bool) -> [JSON] {
        [
            transaction(1, long ? "EXAMPLE SUPERMARKET CENTRAL STATION LOWER LEVEL 0042" : "Example Market", -48_250, category: 1, daysAgo: 0),
            transaction(2, "Corner Café", -6_400, category: 2, daysAgo: 0),
            transaction(3, "Salary", 3_250_000, category: 3, daysAgo: 1),
            transaction(4, "Unknown shop", -129_900, category: nil, daysAgo: 1),
            transaction(5, long ? "EXAMPLE SUPERMARKET CENTRAL STATION LOWER LEVEL 0042" : "Example Market", -31_900, category: 1, daysAgo: 6),
        ]
    }

    private static func transaction(_ number: Int, _ name: String, _ amount: Int, category: Int?, daysAgo: Int) -> JSON {
        [
            "created_at": iso(date(1)), "modified_at": null, "id": id(850 + number), "amount": abs(amount), "currency": "SEK",
            "transaction_date": realDay(daysAgo), "direction": amount < 0 ? "debit" : "credit", "description": name, "name": name, "note": null,
            "category_id": orNull(category.map { id(840 + $0) }), "transaction_type": null, "logo_url": null, "document_count": number == 1 ? 1 : 0,
            "dedup_hash": "preview-\(number)", "bank_account_id": salary, "raw_id": null, "is_business": false, "company_account": false,
            "transfer_id": null, "tags": [] as [String], "reviewed": true, "investment_kind": null,
        ]
    }

    private static func summary(_ long: Bool, empty: Bool) -> JSON {
        let today = Calendar.current.dateComponents([.year, .month], from: .now)
        let months: [JSON] = (0..<12).map { back in
            let month = Calendar.current.dateComponents([.year, .month], from: Calendar.current.date(byAdding: .month, value: back - 11, to: .now)!)
            return ["year": month.year!, "month": month.month!, "income": 3_250_000 + back * 20_000, "spending": 2_100_000 + (back % 4) * 260_000]
        }
        let currency: JSON = [
            "currency": "SEK", "income": 3_250_000, "spending": 2_184_550, "net": 1_065_450, "previous": months[10],
            "average_income": 3_300_000, "average_spending": 2_400_000, "months": months,
            "categories": [
                ["category_id": id(841), "name": long ? "Groceries and everything else for the home" : "Groceries", "color": "#7CB98B", "total": 640_000, "count": 14],
                ["category_id": id(842), "name": "Eating out", "color": "#F2A25C", "total": 312_000, "count": 9],
            ] as [JSON],
            "merchants": [
                ["description": long ? "EXAMPLE SUPERMARKET CENTRAL STATION LOWER LEVEL" : "Example Market", "total": 410_000, "count": 8],
                ["description": "Corner Café", "total": 98_000, "count": 6],
            ] as [JSON],
        ]
        return ["year": today.year!, "month": today.month!, "currencies": empty ? [] : [currency], "uncategorized": empty ? 0 : 3, "transfers": 2]
    }

    private static func investmentAccounts(_ long: Bool) -> [JSON] {
        [
            [
                "bank_account_id": funds, "name": long ? "The long-term fund account for the house one day" : "Funds", "is_business": false, "currency": "SEK",
                "holdings_value": 28_740_000, "cash": 210_000, "total": 28_950_000, "acquired_value": 24_000_000, "deposits": 24_210_000, "withdrawals": 0,
                "net_deposits": 24_210_000, "growth": 4_740_000, "dividends": [] as [JSON], "interest": [] as [JSON], "tax": [] as [JSON], "fees": [] as [JSON],
                "first_transaction": null,
            ],
        ]
    }

    private static func holdings(_ long: Bool) -> [JSON] {
        [
            holding(1, long ? "Example Global Index Fund with a name as long as they come" : "Example Global Index", "mutual_fund", value: 21_240_000, cost: 17_000_000),
            holding(2, "Example Industries", "stock", value: 7_500_000, cost: 8_100_000),
        ]
    }

    private static func holding(_ number: Int, _ name: String, _ type: String, value: Int, cost: Int) -> JSON {
        [
            "security_id": id(860 + number), "bank_account_id": funds, "security_name": name, "ticker": null, "asset_type": type, "currency": "SEK",
            "quantity": 12_500_000, "avg_cost_per_unit": cost / 12, "cost_basis": cost, "current_price": value / 12, "current_value": value,
            "gain_loss": value - cost, "gain_loss_pct": null,
        ]
    }

    // MARK: - Gym

    private static func exercises(_ long: Bool) -> [JSON] {
        [
            exercise(1, long ? "Incline dumbbell bench press with a slow way down" : "Bench press", ["chest", "triceps"], weights: [55, 57.5, 60, 62.5], lastDaysAgo: 0),
            exercise(2, "Squat", ["quads", "glutes"], weights: [80, 85, 90], lastDaysAgo: 3),
            exercise(3, "Pull-up", ["back", "biceps"], weights: [0], lastDaysAgo: 9),
            exercise(4, "Plank", [], weights: [], lastDaysAgo: 0),
        ]
    }

    private static func exercise(_ number: Int, _ name: String, _ muscles: [String], weights: [Double], lastDaysAgo: Int) -> JSON {
        let sets: [JSON] = weights.enumerated().map { index, weight in
            ["performed_on": realDay(lastDaysAgo + (weights.count - 1 - index) * 4), "weight_kg": weight]
        }
        return [
            "id": id(870 + number), "name": name, "muscles": muscles, "created_at": iso(date(1)),
            "last_set": orNull(sets.last), "best_set": orNull(sets.last), "recent_sets": sets,
        ]
    }

    // MARK: - Health

    private static var health: JSON {
        [
            "date": realDay(0), "is_today": true, "insight": "A long night and a calm morning. A walk would do you good.", "bedtime_streak": 3,
            "sleep": sleep, "move": move, "energy": energy, "week": (0..<7).map(healthDay),
        ]
    }

    private static var sleep: JSON {
        [
            "score": 82, "label": "Good", "asleep_secs": 26_400, "usual_asleep_secs": 25_200, "sleep_onset": realTime(0, 0, 10), "wake_time": realTime(0, 7, 45),
            "deep_secs": 4_200, "core_secs": 15_600, "rem_secs": 6_600, "awake_secs": 900, "segments": sleepStages,
        ]
    }

    private static var sleepStages: [JSON] {
        [
            ["stage": "core", "start": realTime(0, 0, 10), "end": realTime(0, 2, 0)],
            ["stage": "deep", "start": realTime(0, 2, 0), "end": realTime(0, 3, 10)],
            ["stage": "rem", "start": realTime(0, 3, 10), "end": realTime(0, 5, 0)],
            ["stage": "core", "start": realTime(0, 5, 0), "end": realTime(0, 7, 45)],
        ]
    }

    private static var move: JSON {
        [
            "score": 64, "label": "On the way", "is_partial_day": true, "steps": 5_240, "usual_steps": 8_100, "active_energy_kcal": 310.0,
            "usual_active_energy_kcal": 450.0, "exercise_minutes": 24.0, "workout_count": 1, "workout_minutes": 45.0,
        ]
    }

    private static var energy: JSON {
        ["score": 71, "label": "Steady", "resting_heart_rate": 54.0, "usual_resting_heart_rate": 56.0, "hrv_ms": 62.0, "usual_hrv_ms": 58.0]
    }

    private static func healthDay(_ index: Int) -> JSON {
        let asleep = 23_000 + index * 700
        let move = 40 + index * 8
        let workout: Double = index % 3 == 0 ? 45 : 0
        return ["date": realDay(6 - index), "asleep_secs": asleep, "move_score": move, "workout_minutes": workout]
    }

    private static var workouts: [JSON] {
        [
            [
                "created_at": iso(date(1)), "modified_at": null, "id": id(880), "healthkit_uuid": id(881), "workout_activity_type": 37,
                "workout_activity_type_name": "running", "start_date": realTime(0, 9, 0), "end_date": realTime(0, 9, 45), "duration": 2_700.0,
                "total_energy_burned": 420.0, "total_distance": 7_200.0, "source_name": "Watch", "source_bundle_id": "com.example", "source_version": null,
                "device_name": null, "workout_metadata": null, "statistics": null,
            ],
        ]
    }

    // MARK: - The real day

    /// For the pages that go by the real date rather than `Clock`.
    private static func realDay(_ daysAgo: Int) -> String {
        DateParsing.dateOnly.string(from: Calendar.current.date(byAdding: .day, value: -daysAgo, to: .now)!)
    }

    private static func realTime(_ daysAgo: Int, _ hour: Int, _ minute: Int) -> String {
        let day = Calendar.current.date(byAdding: .day, value: -daysAgo, to: .now)!
        return iso(Calendar.current.date(bySettingHour: hour, minute: minute, second: 0, of: day)!)
    }
}
#endif
