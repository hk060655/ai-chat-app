import json
import os
import requests
from bs4 import BeautifulSoup
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from openai import OpenAI
from dotenv import load_dotenv

load_dotenv()

app = FastAPI()
app.mount("/static", StaticFiles(directory="static"), name="static")

API_KEY = os.getenv("SUPER_MIND_API_KEY") or os.getenv("AI_BUILDER_TOKEN")

client = OpenAI(
    api_key=API_KEY,
    base_url="https://space.ai-builders.com/backend/v1",
)


# --- Tools ---

def web_search(query: str) -> dict:
    response = requests.post(
        "https://space.ai-builders.com/backend/v1/search/",
        headers={"Authorization": f"Bearer {API_KEY}"},
        json={"keywords": [query], "max_results": 3},
    )
    response.raise_for_status()
    return response.json()


def read_page(url: str) -> str:
    try:
        response = requests.get(url, timeout=10, headers={"User-Agent": "Mozilla/5.0"})
        response.raise_for_status()
    except requests.exceptions.RequestException as e:
        return f"[Error fetching page: {e}]"
    soup = BeautifulSoup(response.text, "html.parser")
    for tag in soup(["script", "style", "nav", "footer", "header"]):
        tag.decompose()
    text = soup.get_text(separator="\n")
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return "\n".join(lines)[:8000]


TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "web_search",
            "description": "Search the web for up-to-date information on a given query.",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "The search query string."}
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_page",
            "description": "Fetch a web page by URL and return its main text content.",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "The full URL to fetch."}
                },
                "required": ["url"],
            },
        },
    },
]

TOOL_MAP = {
    "web_search": lambda args: web_search(args["query"]),
    "read_page": lambda args: read_page(args["url"]),
}


# --- Endpoints ---

@app.get("/")
def root():
    return FileResponse("static/index.html")


class ChatRequest(BaseModel):
    user_message: str


@app.post("/chat")
def chat(request: ChatRequest):
    messages = [{"role": "user", "content": request.user_message}]
    max_turns = 10

    for turn in range(max_turns):
        response = client.chat.completions.create(
            model="gpt-5",
            messages=messages,
            tools=TOOLS,
            tool_choice="auto",
        )
        choice = response.choices[0]
        assistant_message = choice.message
        messages.append(assistant_message)

        if choice.finish_reason == "tool_calls":
            for tc in assistant_message.tool_calls:
                tool_name = tc.function.name
                args = json.loads(tc.function.arguments)
                print(f"[Agent] Decided to call tool: '{tool_name}' with args: {args}")

                result = TOOL_MAP[tool_name](args)
                result_str = result if isinstance(result, str) else json.dumps(result)
                print(f"[System] Tool Output: '{result_str[:300]}{'...' if len(result_str) > 300 else ''}'")

                messages.append({
                    "role": "tool",
                    "tool_call_id": tc.id,
                    "content": result_str,
                })
        else:
            final_answer = assistant_message.content
            print(f"[Agent] Final Answer: '{final_answer}'")

            print("\n" + "="*60)
            print("FULL MESSAGE HISTORY")
            print("="*60)
            for i, msg in enumerate(messages):
                # msg can be a dict or an OpenAI message object
                role = msg["role"] if isinstance(msg, dict) else msg.role
                print(f"\n[{i}] role: {role}")
                if isinstance(msg, dict):
                    print(f"    content: {msg.get('content', '')}")
                    if "tool_call_id" in msg:
                        print(f"    tool_call_id: {msg['tool_call_id']}")
                else:
                    if msg.content:
                        print(f"    content: {msg.content}")
                    if hasattr(msg, "tool_calls") and msg.tool_calls:
                        for tc in msg.tool_calls:
                            print(f"    tool_call: {tc.function.name}({tc.function.arguments})")
            print("="*60 + "\n")

            return {"response": final_answer}

    return {"response": "Max turns reached without a final answer."}
