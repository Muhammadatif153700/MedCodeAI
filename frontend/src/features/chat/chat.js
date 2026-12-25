'use client';

import { useState } from 'react';
import { MessageCircle, Plus, RotateCcw, Send } from 'lucide-react';
import { useApiQuery } from '@/hooks/use-api-query';
import { useAuth } from '@/context/auth-context';
import { PageHeader } from '@/components/layout/workbench';
import { Button, Textarea } from '@/components/ui/controls';
import { Card, EmptyState, Pagination, StatusBadge } from '@/components/ui/surfaces';
import { FetchState, useAction } from '@/features/records/shared';
import { Failure } from '@/features/entities/directory';

export function Chat() {
  const { api } = useAuth();
  const [sessionId,setSessionId] = useState(null);
  const [page,setPage] = useState(1);
  const sessions = useApiQuery('/chat/sessions',{ page,limit:20 });
  const { run,busy,error } = useAction();
  function create() {
    run(async ()=>{
      const { data } = await api('/chat/sessions',{method:'POST',body:{}});
      setSessionId(data.session.id);
      setPage(1);
      sessions.reload();
    });
  }
  return <>
    <PageHeader title="Chatbot" description="Private reference conversations. Verify all guidance before use."/>
    <div className="chat-layout">
      <Card className="chat-sessions">
        <div className="section-heading"><h2>Conversations</h2><Button busy={busy} onClick={create}><Plus size={16}/> New</Button></div>
        <Failure error={error}/><FetchState query={sessions}/>
        {sessions.data?.map(session=><button key={session.id} className={`session-row ${session.id===sessionId?'selected':''}`} onClick={()=>setSessionId(session.id)}>
          <MessageCircle size={16}/><span>{session.title || `Conversation ${session.id}`}</span>
        </button>)}
        <Pagination meta={sessions.meta} onPage={setPage}/>
      </Card>
      <Card className="chat-panel">{sessionId ? <Conversation key={sessionId} id={sessionId}/> :
        <EmptyState title="Choose a conversation" description="Select New to start a private conversation."/>}</Card>
    </div>
  </>;
}

function Conversation({ id }) {
  const { api } = useAuth();
  const [text,setText] = useState('');
  const [page,setPage] = useState(1);
  const [sources,setSources] = useState({});
  const { busy,error,run } = useAction();
  const path = `/chat/sessions/${id}/messages`;
  const messages = useApiQuery(path,{page,limit:50});
  function send(retryMessageId) {
    run(async ()=>{
      const body = retryMessageId ? {retryMessageId} : {content:text.trim()};
      const { data } = await api(path,{method:'POST',body});
      // Only the write response identifies the source and retry target.
      setSources(old=>({...old,[data.assistantMessage.id]:{source:data.source,retry:data.retryMessageId}}));
      if (!retryMessageId) {
        setText('');
        setPage(Math.ceil((messages.meta.total+2)/50));
      }
      messages.reload();
    });
  }
  return <>
    <FetchState query={messages}/>
    <div className="message-list">{messages.data?.map((message,index)=>{
      // The service reserves adjacent user/assistant pairs, including on provider failure.
      const previous = messages.data[index-1];
      const fallback = message.sender==='ASSISTANT' && previous?.sender==='USER'
        && message.content==='No AI answer is available. Retry this question using its user message ID.';
      const info = fallback ? {source:'FALLBACK',retry:previous.id} : sources[message.id];
      return <article key={message.id} className={message.sender==='USER'?'message user-message':'message'}>
        <strong>{message.sender==='USER'?'You':'Assistant'}</strong><p>{message.content}</p>
        {info && <StatusBadge tone={info.retry?'warning':'success'}>{info.source}</StatusBadge>}
        {info?.retry && <Button variant="secondary" disabled={busy} onClick={()=>send(info.retry)}><RotateCcw size={14}/> Retry</Button>}
      </article>;
    })}</div>
    <Pagination meta={messages.meta} onPage={setPage}/>
    <div className="chat-compose">
      <Textarea label="Message" maxLength={2000} disabled={busy} value={text} onChange={e=>setText(e.target.value)} hint="Do not include secrets or identifiable clinical data."/>
      <Button busy={busy} disabled={!text.trim() || !messages.meta} onClick={()=>send()}><Send size={16}/> Send</Button>
    </div>
    <Failure error={error}/>
  </>;
}
