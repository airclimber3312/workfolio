import json
import unittest
from unittest.mock import patch
from backend.notes import ollama

class NotesOllamaTests(unittest.TestCase):
    def test_only_allowlisted_local_models(self):
        self.assertEqual(ollama.model_name('ollama:phi4-mini'),'phi4-mini')
        for name in ('ollama:remote-cloud','http://example.com/model','ollama:llama4:maverick'):
            with self.assertRaises(ValueError):ollama.model_name(name)

    def test_transport_is_fixed_loopback_and_closes(self):
        class Response:
            status=200
            def read(self,limit):return b'{"models":[]}'
        with patch.object(ollama.http.client,'HTTPConnection') as factory:
            conn=factory.return_value;conn.getresponse.return_value=Response()
            self.assertFalse(ollama.status('ollama:phi4-mini')['installed'])
            factory.assert_called_once_with('127.0.0.1',11434,timeout=5)
            conn.close.assert_called_once()

    def test_streamed_draft_excludes_thinking_and_cpu_option(self):
        calls=[]
        def request(endpoint,payload=None,stream=False):
            calls.append((endpoint,payload))
            if endpoint=='tags':yield {'models':[{'name':'deepseek-r1:1.5b'}]}
            else:
                yield {'message':{'thinking':'private reasoning','content':'<think>reasoning</think>## Minutes\n'}}
                yield {'done':True,'message':{'content':'Maya owns the task.'}}
        with patch.object(ollama,'request',request),patch.object(ollama,'emit'):
            result=ollama.assistant({'model':'ollama:deepseek-r1:1.5b','device':'cpu','text':'Maya will do the task Friday.'},'Summarize')
        self.assertEqual(result['text'],'## Minutes\nMaya owns the task.')
        self.assertEqual(calls[-1][1]['options']['num_gpu'],0)
        self.assertEqual(calls[-1][1]['keep_alive'],0)
        self.assertIn('Friday',calls[-1][1]['messages'][-1]['content'])

    def test_pull_progress_and_large_model_manual_only(self):
        with patch.object(ollama,'request',return_value=iter([{'digest':'sha256:x','total':10,'completed':5},{'digest':'sha256:x','total':10,'completed':10},{'status':'success'}])),patch.object(ollama,'status',return_value={'installed':True}),patch.object(ollama,'report_direct') as progress,patch.object(ollama,'emit'):
            self.assertTrue(ollama.prepare('ollama:phi4-mini')['installed'])
            self.assertTrue(any(call.args[1:]==(5,10,'downloading') for call in progress.call_args_list))
        with self.assertRaisesRegex(ValueError,'67 GB'):ollama.prepare('ollama:llama4:scout')

    def test_long_sources_all_chunks_are_used(self):
        sources=[]
        def request(endpoint,payload=None,stream=False):
            if endpoint=='tags':yield {'models':[{'name':'phi4-mini:latest'}]}
            else:
                sources.append(payload['messages'][-1]['content'])
                yield {'done':True,'message':{'content':'Fact '+str(len(sources))}}
        with patch.object(ollama,'request',request),patch.object(ollama,'emit'):
            ollama.assistant({'model':'ollama:phi4-mini','text':'x'*9500+' LAST FACT'},'Tasks')
        self.assertIn('LAST FACT',sources[1])
        self.assertIn('Fact 1',sources[-1])
        self.assertIn('Fact 2',sources[-1])
